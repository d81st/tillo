import type { z } from 'zod';
import { pool } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import type { AuthUser } from '../../middleware/auth.js';
import { withTx, num, type Db } from '../../core/lib/db.js';
import { audit } from '../../core/lib/audit.js';
import { resolveCustomer } from '../../core/lib/customers.js';
import { requireOpenShift } from '../../core/lib/shift.js';
import { settle } from '../../core/lib/settlement.js';
import type { cancelPassSchema, passPlanSchema, sellPassSchema } from './salon.passes.schema.js';

function planView(r: Record<string, unknown>) {
  return {
    id: r.id as number,
    name: r.name as string,
    visits: r.visits as number,
    price: num(r.price),
    validDays: (r.valid_days as number | null) ?? null,
    serviceId: (r.service_id as number | null) ?? null,
    serviceName: (r.service_name as string | null) ?? '',
    isActive: r.is_active as boolean,
    sortOrder: r.sort_order as number,
  };
}

function passView(r: Record<string, unknown>) {
  return {
    id: r.id as number,
    customerId: r.customer_id as number,
    customerName: (r.customer_name as string) ?? '',
    name: r.name as string,
    serviceId: (r.service_id as number | null) ?? null,
    visitsTotal: r.visits_total as number,
    visitsLeft: r.visits_left as number,
    price: num(r.price),
    expiresAt: (r.expires_at as Date | null) ?? null,
    status: r.status as string,
    soldAt: r.sold_at as Date,
  };
}

export async function listPassPlans(includeHidden: boolean) {
  const { rows } = await pool.query(
    `SELECT p.*, s.name AS service_name FROM salon_pass_plans p
     LEFT JOIN services s ON s.id = p.service_id
     ${includeHidden ? '' : 'WHERE p.is_active'}
     ORDER BY p.sort_order, p.id`,
  );
  return rows.map(planView);
}

export async function savePassPlan(id: number | null, d: z.infer<typeof passPlanSchema>) {
  if (d.serviceId) {
    const svc = await pool.query('SELECT id FROM services WHERE id = $1', [d.serviceId]);
    if (!svc.rows[0]) throw new HttpError(400, 'Услуга не найдена', 'VALIDATION', 'serviceId');
  }
  if (id) {
    const { rowCount } = await pool.query(
      `UPDATE salon_pass_plans SET name = $1, visits = $2, price = $3, valid_days = $4, service_id = $5, is_active = $6, sort_order = $7
       WHERE id = $8`,
      [d.name, d.visits, d.price, d.validDays, d.serviceId, d.isActive, d.sortOrder, id],
    );
    if (!rowCount) throw new HttpError(404, 'Абонемент не найден');
  } else {
    const { rows } = await pool.query(
      `INSERT INTO salon_pass_plans (name, visits, price, valid_days, service_id, is_active, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [d.name, d.visits, d.price, d.validDays, d.serviceId, d.isActive, d.sortOrder],
    );
    id = rows[0].id;
  }
  const { rows } = await pool.query(
    `SELECT p.*, s.name AS service_name FROM salon_pass_plans p LEFT JOIN services s ON s.id = p.service_id WHERE p.id = $1`,
    [id],
  );
  return planView(rows[0]);
}

export async function customerPasses(customerId: number) {
  const { rows } = await pool.query(
    `SELECT p.*, c.name AS customer_name FROM customer_salon_passes p
     JOIN customers c ON c.id = p.customer_id
     WHERE p.customer_id = $1 AND p.status = 'active' AND p.visits_left > 0
       AND (p.expires_at IS NULL OR p.expires_at > now())
     ORDER BY p.sold_at`,
    [customerId],
  );
  return rows.map(passView);
}

/** Продать пакет визитов. Деньги сразу в кассу, в выручку услуги они попадут при визите. */
export async function sellPass(d: z.infer<typeof sellPassSchema>, user: AuthUser) {
  if (d.settlement.debt) throw new HttpError(400, 'Абонемент в долг не продаётся — только за деньги', 'VALIDATION', 'debt');
  const id = await withTx(async (client) => {
    const shift = await requireOpenShift(client);
    const plan = await client.query<{ id: number; name: string; visits: number; price: string; valid_days: number | null; service_id: number | null; is_active: boolean }>(
      'SELECT id, name, visits, price, valid_days, service_id, is_active FROM salon_pass_plans WHERE id = $1',
      [d.planId],
    );
    const p = plan.rows[0];
    if (!p || !p.is_active) throw new HttpError(400, 'Абонемент не найден или снят с продажи', 'VALIDATION', 'planId');
    const customerId = (await resolveCustomer(client, d.customer))!;
    const price = num(p.price);
    let settlement = d.settlement;
    if (d.payRest && price > 0) {
      const parts = settlement.payments.reduce((s, x) => s + x.amount, 0);
      if (price - parts > 0) settlement = { ...settlement, payments: [...settlement.payments, { method: d.payRest, amount: price - parts }] };
    }
    const paid = settlement.payments.reduce((s, x) => s + x.amount, 0);
    if (paid !== price) throw new HttpError(400, `К оплате ${price.toLocaleString('ru-RU')} сум — внесено ${paid.toLocaleString('ru-RU')}`, 'VALIDATION', 'payments');
    const row = await client.query<{ id: number }>(
      `INSERT INTO customer_salon_passes (customer_id, plan_id, service_id, name, visits_total, visits_left, price, expires_at, shift_id, sold_by)
       VALUES ($1, $2, $3, $4, $5, $5, $6, CASE WHEN $7::int IS NULL THEN NULL ELSE now() + make_interval(days => $7::int) END, $8, $9)
       RETURNING id`,
      [customerId, p.id, p.service_id, p.name, p.visits, price, p.valid_days, shift.id, user.id],
    );
    await settle(client, { due: price, settlement, source: 'membership', ref: { type: 'salon_pass', id: row.rows[0].id }, user, shiftId: shift.id, debtReason: 'Абонемент салона' });
    await audit(client, user.id, 'salon_pass.sell', 'customer', customerId, null, { passId: row.rows[0].id, plan: p.name, price, visits: p.visits });
    return row.rows[0].id;
  });
  const { rows } = await pool.query(
    `SELECT p.*, c.name AS customer_name FROM customer_salon_passes p JOIN customers c ON c.id = p.customer_id WHERE p.id = $1`,
    [id],
  );
  return passView(rows[0]);
}

export async function cancelPass(id: number, d: z.infer<typeof cancelPassSchema>, user: AuthUser) {
  await withTx(async (client) => {
    const { rows } = await client.query<{ customer_id: number; status: string; visits_left: number; visits_total: number; price: string }>(
      'SELECT customer_id, status, visits_left, visits_total, price FROM customer_salon_passes WHERE id = $1 FOR UPDATE',
      [id],
    );
    const p = rows[0];
    if (!p) throw new HttpError(404, 'Абонемент не найден');
    if (p.status !== 'active') throw new HttpError(409, 'Абонемент уже отменён', 'NOT_ACTIVE');
    const fair = Math.round((num(p.price) * p.visits_left) / p.visits_total);
    const refund = d.refund ?? fair;
    if (refund > num(p.price)) throw new HttpError(400, 'Вернуть больше, чем заплатили, нельзя', 'VALIDATION', 'refund');
    if (refund > 0) {
      const shift = await requireOpenShift(client);
      await client.query(
        `INSERT INTO payments (created_by, shift_id, method, amount, source, kind, ref_type, ref_id, note)
         VALUES ($1, $2, $3, $4, 'membership', 'refund', 'salon_pass', $5, 'Возврат за абонемент салона')`,
        [user.id, shift.id, d.refundMethod, -refund, id],
      );
    }
    await client.query(
      `UPDATE customer_salon_passes SET status = 'cancelled', cancelled_by = $1, cancelled_at = now(), cancel_reason = $2, refund_amount = $3 WHERE id = $4`,
      [user.id, d.reason, refund, id],
    );
    await audit(client, user.id, 'salon_pass.cancel', 'customer', p.customer_id, { visitsLeft: p.visits_left }, { refund }, d.reason);
  });
  return { ok: true };
}

/**
 * Списать одно посещение и вернуть, какую часть услуг оно закрывает.
 * Пакет на конкретную услугу покрывает только её строки. Общий пакет — все услуги визита.
 */
export async function applySalonPass(
  db: Db,
  a: {
    passId: number;
    customerId: number | null;
    lines: Array<{ service_id: number | null; price: number; qty: number }>;
    servicesAmount: number;
    servicesAfterDiscount: number;
  },
): Promise<{ amount: number; passId: number }> {
  const { rows } = await db.query<{
    id: number;
    customer_id: number;
    service_id: number | null;
    status: string;
    visits_left: number;
    expires_at: Date | null;
  }>('SELECT id, customer_id, service_id, status, visits_left, expires_at FROM customer_salon_passes WHERE id = $1 FOR UPDATE', [a.passId]);
  const p = rows[0];
  if (!p || p.status !== 'active') throw new HttpError(400, 'Абонемент не найден или отменён', 'VALIDATION', 'salonPassId');
  if (!a.customerId || p.customer_id !== a.customerId) throw new HttpError(400, 'Это абонемент другого клиента', 'VALIDATION', 'salonPassId');
  if (p.expires_at && p.expires_at.getTime() < Date.now()) throw new HttpError(400, 'Срок абонемента вышел', 'MEMBERSHIP_EXPIRED', 'salonPassId');
  if (p.visits_left <= 0) throw new HttpError(400, 'На абонементе не осталось визитов', 'MEMBERSHIP_EMPTY', 'salonPassId');
  const matched = p.service_id
    ? a.lines.filter((l) => l.service_id === p.service_id).reduce((s, l) => s + l.price * l.qty, 0)
    : a.servicesAmount;
  if (matched <= 0) throw new HttpError(400, 'Этот абонемент не покрывает услуги визита', 'VALIDATION', 'salonPassId');
  const amount = a.servicesAmount > 0 ? Math.round((a.servicesAfterDiscount * matched) / a.servicesAmount) : 0;
  await db.query('UPDATE customer_salon_passes SET visits_left = visits_left - 1 WHERE id = $1', [p.id]);
  return { amount, passId: p.id };
}
