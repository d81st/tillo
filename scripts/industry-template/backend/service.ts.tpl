import type { z } from 'zod';
import { query } from '../../db/pool.js';
import { num, withTx } from '../../core/lib/db.js';
import { audit } from '../../core/lib/audit.js';
import { resolveCustomer } from '../../core/lib/customers.js';
import { likeContains } from '../../core/lib/like.js';
import { requireOpenShift } from '../../core/lib/shift.js';
import { settle } from '../../core/lib/settlement.js';
import { HttpError } from '../../middleware/errors.js';
import type { AuthUser } from '../../middleware/auth.js';
import type { itemSchema, listQuery, payItemSchema } from './__KEY__.schema.js';
import type { __PASCAL__Item, __PASCAL__List, __PASCAL__Status } from './__KEY__.types.js';

/** __LABEL__: записи и оплата. Деньги идут в общую кассу через settle(), «за что» — __KEY___item + номер записи */

interface Row {
  id: number;
  title: string;
  note: string;
  amount: string;
  settled: string;
  status: __PASCAL__Status;
  customer_id: number | null;
  customer_name: string | null;
  customer_phone: string | null;
  created_at: Date;
  updated_at: Date;
}

const SELECT = `SELECT i.id, i.title, i.note, i.amount, i.settled, i.status, i.customer_id, c.name AS customer_name, c.phone AS customer_phone,
                       i.created_at, i.updated_at
                FROM __KEY___items i LEFT JOIN customers c ON c.id = i.customer_id`;

const view = (r: Row): __PASCAL__Item => ({
  id: r.id,
  title: r.title,
  note: r.note,
  amount: num(r.amount),
  settled: num(r.settled),
  status: r.status,
  customerId: r.customer_id,
  customerName: r.customer_name,
  customerPhone: r.customer_phone,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
});

async function getItem(id: number): Promise<__PASCAL__Item> {
  const { rows } = await query<Row>(`${SELECT} WHERE i.id = $1`, [id]);
  if (!rows[0]) throw new HttpError(404, 'Запись не найдена');
  return view(rows[0]);
}

export async function list__PASCAL__(f: z.infer<typeof listQuery>): Promise<__PASCAL__List> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.status) {
    params.push(f.status);
    where.push(`i.status = $${params.length}`);
  }
  if (f.q) {
    params.push(likeContains(f.q));
    where.push(`(LOWER(i.title) LIKE $${params.length} ESCAPE '\\' OR LOWER(COALESCE(c.name, '')) LIKE $${params.length} ESCAPE '\\')`);
  }
  const { rows } = await query<Row>(`${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY i.id DESC LIMIT 500`, params);
  const totals = await query<{ open: number; unpaid: string }>(
    `SELECT COUNT(*) FILTER (WHERE status IN ('new', 'in_work'))::int AS open,
            COALESCE(SUM(amount - settled) FILTER (WHERE status <> 'cancelled' AND amount > settled), 0) AS unpaid
     FROM __KEY___items`,
  );
  return { items: rows.map(view), open: totals.rows[0].open, unpaid: num(totals.rows[0].unpaid) };
}

export async function create__PASCAL__(d: z.infer<typeof itemSchema>, user: AuthUser): Promise<__PASCAL__Item> {
  const id = await withTx(async (db) => {
    const customerId = await resolveCustomer(db, d, false);
    const { rows } = await db.query<{ id: number }>(
      'INSERT INTO __KEY___items (title, note, amount, customer_id, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [d.title, d.note, d.amount, customerId, user.id],
    );
    await audit(db, user.id, '__KEY__.create', '__KEY___item', rows[0].id, null, { title: d.title, amount: d.amount });
    return rows[0].id;
  });
  return getItem(id);
}

export async function update__PASCAL__(id: number, d: z.infer<typeof itemSchema>, user: AuthUser): Promise<__PASCAL__Item> {
  await withTx(async (db) => {
    const cur = await db.query<{ settled: string; amount: string }>('SELECT settled, amount FROM __KEY___items WHERE id = $1 FOR UPDATE', [id]);
    if (!cur.rows[0]) throw new HttpError(404, 'Запись не найдена');
    // Сумма не меньше уже оплаченного: иначе оплата «уйдёт в минус»
    if (d.amount < num(cur.rows[0].settled)) {
      throw new HttpError(400, `Уже оплачено ${num(cur.rows[0].settled).toLocaleString('ru-RU')} сум — сумма не может быть меньше`, 'VALIDATION', 'amount');
    }
    const customerId = await resolveCustomer(db, d, false);
    await db.query('UPDATE __KEY___items SET title = $2, note = $3, amount = $4, customer_id = $5, updated_at = now() WHERE id = $1', [id, d.title, d.note, d.amount, customerId]);
    await audit(db, user.id, '__KEY__.update', '__KEY___item', id, { amount: num(cur.rows[0].amount) }, { title: d.title, amount: d.amount });
  });
  return getItem(id);
}

export async function setStatus__PASCAL__(id: number, status: __PASCAL__Status, user: AuthUser): Promise<__PASCAL__Item> {
  await withTx(async (db) => {
    const cur = await db.query<{ status: string; settled: string }>('SELECT status, settled FROM __KEY___items WHERE id = $1 FOR UPDATE', [id]);
    if (!cur.rows[0]) throw new HttpError(404, 'Запись не найдена');
    if (status === 'cancelled' && num(cur.rows[0].settled) > 0) {
      throw new HttpError(400, 'По записи уже приняты деньги — отменить нельзя, сначала верните оплату', 'HAS_PAYMENTS');
    }
    await db.query('UPDATE __KEY___items SET status = $2, updated_at = now() WHERE id = $1', [id, status]);
    await audit(db, user.id, '__KEY__.status', '__KEY___item', id, { status: cur.rows[0].status }, { status });
  });
  return getItem(id);
}

/** Принять оплату по записи: в смену, в общую кассу; больше остатка принять нельзя */
export async function pay__PASCAL__(id: number, d: z.infer<typeof payItemSchema>, user: AuthUser): Promise<__PASCAL__Item> {
  await withTx(async (db) => {
    const cur = await db.query<{ title: string; amount: string; settled: string; status: string }>('SELECT title, amount, settled, status FROM __KEY___items WHERE id = $1 FOR UPDATE', [id]);
    const it = cur.rows[0];
    if (!it) throw new HttpError(404, 'Запись не найдена');
    if (it.status === 'cancelled') throw new HttpError(400, 'Запись отменена — оплату принять нельзя', 'CANCELLED');
    const left = num(it.amount) - num(it.settled);
    if (d.amount > left) throw new HttpError(400, `К оплате осталось ${Math.max(0, left).toLocaleString('ru-RU')} сум`, 'VALIDATION', 'amount');
    const shift = await requireOpenShift(db);
    await settle(db, { due: d.amount, settlement: { payments: d.payments, debt: d.debt }, source: '__KEY__', ref: { type: '__KEY___item', id }, user, shiftId: shift.id, debtReason: it.title });
    await db.query('UPDATE __KEY___items SET settled = settled + $2, updated_at = now() WHERE id = $1', [id, d.amount]);
    await audit(db, user.id, '__KEY__.pay', '__KEY___item', id, null, { amount: d.amount });
  });
  return getItem(id);
}
