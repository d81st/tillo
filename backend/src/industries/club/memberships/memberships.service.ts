import { z } from 'zod';
import { pool, query } from '../../../db/pool.js';
import { HttpError } from '../../../middleware/errors.js';
import { withTx, num, type Db } from '../../../core/lib/db.js';
import { audit } from '../../../core/lib/audit.js';
import { requireOpenShift } from '../../../core/lib/shift.js';
import { resolveCustomer } from '../../../core/lib/customers.js';
import { settle } from '../../../core/lib/settlement.js';
import type { cancelSchema, planSchema, sellSchema } from './memberships.schema.js';
import type { MembershipView, PlanView } from './memberships.types.js';
import type { AuthUser } from '../../../middleware/auth.js';

function planView(r: Record<string, unknown>): PlanView {
  return {
    id: r.id as number,
    name: r.name as string,
    minutes: r.minutes as number,
    price: num(r.price),
    validDays: (r.valid_days as number | null) ?? null,
    zone: r.zone as string,
    isActive: r.is_active as boolean,
    sortOrder: r.sort_order as number,
  };
}

export async function listPlans(all: boolean) {
  const { rows } = await query(`SELECT * FROM membership_plans ${all ? '' : 'WHERE is_active'} ORDER BY sort_order, price, id`);
  return rows.map(planView);
}

export async function savePlan(id: number | null, d: z.infer<typeof planSchema>, userId: number) {
  const params = [d.name, d.minutes, d.price, d.validDays, d.zone, d.isActive, d.sortOrder];
  const { rows } = id
    ? await query(
        `UPDATE membership_plans SET name = $1, minutes = $2, price = $3, valid_days = $4, zone = $5, is_active = $6, sort_order = $7
         WHERE id = $8 RETURNING *`,
        [...params, id],
      )
    : await query(
        `INSERT INTO membership_plans (name, minutes, price, valid_days, zone, is_active, sort_order) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        params,
      );
  if (!rows[0]) throw new HttpError(404, 'Абонемент не найден');
  await audit(pool, userId, id ? 'membership.plan_update' : 'membership.plan_create', 'membership_plan', rows[0].id, null, d);
  return planView(rows[0]);
}

const MEMBERSHIP_SELECT = `
  SELECT m.*, c.name AS customer_name, c.phone AS customer_phone, COALESCE(NULLIF(u.full_name, ''), u.username) AS sold_by_name
  FROM customer_memberships m
  JOIN customers c ON c.id = m.customer_id
  LEFT JOIN users u ON u.id = m.sold_by`;

function membershipView(r: Record<string, unknown>): MembershipView {
  const expiresAt = (r.expires_at as Date | null) ?? null;
  const left = r.minutes_left as number;
  const state: MembershipView['state'] =
    r.status === 'cancelled' ? 'cancelled' : left <= 0 ? 'used' : expiresAt && expiresAt.getTime() < Date.now() ? 'expired' : 'active';
  return {
    id: r.id as number,
    customerId: r.customer_id as number,
    customerName: r.customer_name as string,
    customerPhone: (r.customer_phone as string) ?? '',
    name: r.name as string,
    minutesTotal: r.minutes_total as number,
    minutesLeft: left,
    price: num(r.price),
    zone: r.zone as string,
    expiresAt,
    soldAt: r.sold_at as Date,
    soldBy: (r.sold_by_name as string | null) ?? null,
    state,
    refundAmount: num(r.refund_amount),
  };
}

/** Последние проданные абонементы: действующие сверху; поиск по имени или телефону клиента */
export async function listMemberships(q: string) {
  const needle = q.trim();
  const { rows } = await query(
    `${MEMBERSHIP_SELECT}
     WHERE ($1 = '' OR c.name ILIKE '%' || $1 || '%' OR c.phone LIKE '%' || $1 || '%')
     ORDER BY (m.status = 'active' AND m.minutes_left > 0 AND (m.expires_at IS NULL OR m.expires_at > now())) DESC, m.sold_at DESC
     LIMIT 100`,
    [needle.replace(/[%_\\]/g, '')],
  );
  return rows.map(membershipView);
}

/** Абонементы клиента — для закрытия сессии: действующие сверху */
export async function customerMemberships(customerId: number) {
  const { rows } = await query(`${MEMBERSHIP_SELECT} WHERE m.customer_id = $1 ORDER BY m.sold_at DESC LIMIT 20`, [customerId]);
  return rows.map(membershipView);
}

async function one(db: Db, id: number) {
  const { rows } = await db.query(`${MEMBERSHIP_SELECT} WHERE m.id = $1`, [id]);
  if (!rows[0]) throw new HttpError(404, 'Абонемент не найден');
  return membershipView(rows[0]);
}

/** Продать абонемент: деньги — предоплата в кассу смены (в выручку — когда минуты сыграны) */
export async function sellMembership(d: z.infer<typeof sellSchema>, user: AuthUser) {
  if (d.settlement.debt) throw new HttpError(400, 'Абонемент в долг не продаётся — только за деньги', 'VALIDATION', 'debt');
  const id = await withTx(async (client) => {
    const shift = await requireOpenShift(client);
    const plan = await client.query<{ id: number; name: string; minutes: number; price: string; valid_days: number | null; zone: string; is_active: boolean }>(
      'SELECT id, name, minutes, price, valid_days, zone, is_active FROM membership_plans WHERE id = $1',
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
    const m = await client.query<{ id: number }>(
      `INSERT INTO customer_memberships (customer_id, plan_id, name, minutes_total, minutes_left, price, zone, expires_at, shift_id, sold_by)
       VALUES ($1, $2, $3, $4, $4, $5, $6, CASE WHEN $7::int IS NULL THEN NULL ELSE now() + make_interval(days => $7::int) END, $8, $9)
       RETURNING id`,
      [customerId, p.id, p.name, p.minutes, price, p.zone, p.valid_days, shift.id, user.id],
    );
    await settle(client, { due: price, settlement, source: 'membership', ref: { type: 'membership', id: m.rows[0].id }, user, shiftId: shift.id, debtReason: 'Абонемент' });
    await audit(client, user.id, 'membership.sell', 'customer', customerId, null, { membershipId: m.rows[0].id, plan: p.name, price, minutes: p.minutes });
    return m.rows[0].id;
  });
  return one(pool, id);
}

/**
 * Отменить абонемент и вернуть деньги за неиспользованные минуты (по умолчанию — пропорционально остатку).
 * Возврат — из кассы открытой смены тем же счётом предоплат.
 */
export async function cancelMembership(id: number, d: z.infer<typeof cancelSchema>, user: AuthUser) {
  await withTx(async (client) => {
    const { rows } = await client.query<{ customer_id: number; status: string; minutes_left: number; minutes_total: number; price: string }>(
      'SELECT customer_id, status, minutes_left, minutes_total, price FROM customer_memberships WHERE id = $1 FOR UPDATE',
      [id],
    );
    const m = rows[0];
    if (!m) throw new HttpError(404, 'Абонемент не найден');
    if (m.status !== 'active') throw new HttpError(409, 'Абонемент уже отменён', 'NOT_ACTIVE');
    const fair = Math.round((num(m.price) * m.minutes_left) / m.minutes_total);
    const refund = d.refund ?? fair;
    if (refund > num(m.price)) throw new HttpError(400, 'Вернуть больше, чем заплатили, нельзя', 'VALIDATION', 'refund');
    let shiftId: number | null = null;
    if (refund > 0) {
      const shift = await requireOpenShift(client);
      shiftId = shift.id;
      await client.query(
        `INSERT INTO payments (created_by, shift_id, method, amount, source, kind, ref_type, ref_id, note)
         VALUES ($1, $2, $3, $4, 'membership', 'refund', 'membership', $5, 'Возврат за абонемент')`,
        [user.id, shiftId, d.refundMethod, -refund, id],
      );
    }
    await client.query(
      `UPDATE customer_memberships SET status = 'cancelled', cancelled_by = $1, cancelled_at = now(), cancel_reason = $2, refund_amount = $3 WHERE id = $4`,
      [user.id, d.reason, refund, id],
    );
    await audit(client, user.id, 'membership.cancel', 'customer', m.customer_id, { minutesLeft: m.minutes_left }, { refund, shiftId }, d.reason);
  });
  return one(pool, id);
}

/**
 * Оплатить время сессии абонементом: списать сыгранные минуты (сколько есть) и вернуть,
 * на какую сумму из стоимости времени это пришлось. Абонемент — того же клиента, не просрочен, своей зоны.
 */
export async function applyMembership(
  db: Db,
  a: { membershipId: number; sessionId: number; customerId: number | null; customerName: string; stationId: number; minutes: number; timeAmount: number },
): Promise<{ minutes: number; amount: number; customerId: number; name: string }> {
  const { rows } = await db.query<{ id: number; customer_id: number; name: string; status: string; minutes_left: number; zone: string; expires_at: Date | null; customer_name: string }>(
    `SELECT m.id, m.customer_id, m.name, m.status, m.minutes_left, m.zone, m.expires_at, c.name AS customer_name
     FROM customer_memberships m JOIN customers c ON c.id = m.customer_id WHERE m.id = $1 FOR UPDATE OF m`,
    [a.membershipId],
  );
  const m = rows[0];
  if (!m || m.status !== 'active') throw new HttpError(400, 'Абонемент не найден или отменён', 'VALIDATION', 'membershipId');
  // Тратить часы можно только на сессию владельца абонемента. Сессия без гостя привязывается к нему,
  // а сессия на другого гостя (по карточке или по имени) — нет: чужие часы не списать
  const otherGuest = a.customerId ? m.customer_id !== a.customerId : !!a.customerName.trim() && a.customerName.trim().toLowerCase() !== m.customer_name.trim().toLowerCase();
  if (otherGuest) throw new HttpError(400, 'Это абонемент другого клиента', 'VALIDATION', 'membershipId');
  if (m.expires_at && m.expires_at.getTime() < Date.now()) throw new HttpError(400, 'Срок абонемента вышел', 'MEMBERSHIP_EXPIRED', 'membershipId');
  if (m.minutes_left <= 0) throw new HttpError(400, 'На абонементе не осталось минут', 'MEMBERSHIP_EMPTY', 'membershipId');
  if (m.zone) {
    const st = await db.query<{ zone: string }>('SELECT zone FROM stations WHERE id = $1', [a.stationId]);
    if ((st.rows[0]?.zone ?? '') !== m.zone) throw new HttpError(400, `Абонемент только для зоны «${m.zone}»`, 'VALIDATION', 'membershipId');
  }
  const minutes = Math.min(a.minutes, m.minutes_left);
  // Сумма — доля стоимости времени за списанные минуты (ночной тариф, пакет — как насчитала касса)
  const amount = a.minutes > 0 ? Math.round((a.timeAmount * minutes) / a.minutes) : 0;
  if (minutes > 0) await db.query('UPDATE customer_memberships SET minutes_left = minutes_left - $1 WHERE id = $2', [minutes, m.id]);
  return { minutes, amount, customerId: m.customer_id, name: m.name };
}
