import { randomInt } from 'node:crypto';
import type { z } from 'zod';
import { audit, type AuthUser, type Db, HttpError, num, payBack, pool, requireOpenShift, resolveCustomer, settle, withTx } from '@hub/kit';
import { prepaidState } from './salon.prepaid.js';
import type { SalonGiftSold } from './salon.types.js';
import type { cancelGiftSchema, sellGiftSchema } from './salon.gifts.schema.js';

/** Время для экрана — строкой ISO (через функцию дата пришла бы датой, а экран считает от строки) */
const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : null);

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function giftCode() {
  let s = '';
  for (let i = 0; i < 8; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return s;
}

function giftView(r: Record<string, unknown>) {
  return {
    id: r.id as number,
    code: r.code as string,
    amount: num(r.amount),
    balance: num(r.balance),
    buyerCustomerId: (r.buyer_customer_id as number | null) ?? null,
    buyerName: (r.buyer_name as string | null) ?? '',
    recipientName: (r.recipient_name as string) ?? '',
    expiresAt: iso(r.expires_at),
    status: r.status as string,
    soldAt: iso(r.sold_at)!,
  };
}

const GIFT_SQL = `SELECT g.*, c.name AS buyer_name
  FROM salon_gift_cards g LEFT JOIN customers c ON c.id = g.buyer_customer_id`;

/** Продать сертификат. Деньги сразу в кассу, в выручку услуги они попадут при визите. */
export async function sellGift(d: z.infer<typeof sellGiftSchema>, user: AuthUser) {
  if (d.settlement.debt) throw new HttpError(400, 'Сертификат в долг не продаётся — только за деньги', 'VALIDATION', 'debt');
  const id = await withTx(async (client) => {
    const shift = await requireOpenShift(client);
    const customerId = d.customer ? await resolveCustomer(client, d.customer, false) : null;
    let settlement = d.settlement;
    if (d.payRest) {
      const parts = settlement.payments.reduce((s, x) => s + x.amount, 0);
      if (d.amount - parts > 0) settlement = { ...settlement, payments: [...settlement.payments, { method: d.payRest, amount: d.amount - parts }] };
    }
    const paid = settlement.payments.reduce((s, x) => s + x.amount, 0);
    if (paid !== d.amount) throw new HttpError(400, `К оплате ${d.amount.toLocaleString('ru-RU')} сум — внесено ${paid.toLocaleString('ru-RU')}`, 'VALIDATION', 'payments');
    let code = '';
    for (let i = 0; i < 8; i++) {
      code = giftCode();
      const taken = await client.query('SELECT 1 FROM salon_gift_cards WHERE code = $1', [code]);
      if (!taken.rowCount) break;
      code = '';
    }
    if (!code) throw new HttpError(500, 'Не удалось выдать код сертификата');
    const row = await client.query<{ id: number }>(
      `INSERT INTO salon_gift_cards (code, amount, balance, buyer_customer_id, recipient_name, expires_at, shift_id, sold_by)
       VALUES ($1, $2, $2, $3, $4, CASE WHEN $5::int IS NULL THEN NULL ELSE now() + make_interval(days => $5::int) END, $6, $7)
       RETURNING id`,
      [code, d.amount, customerId, d.recipientName, d.validDays, shift.id, user.id],
    );
    await settle(client, { due: d.amount, settlement, source: 'membership', ref: { type: 'salon_gift', id: row.rows[0].id }, user, shiftId: shift.id, debtReason: 'Сертификат салона' });
    await audit(client, user.id, 'salon_gift.sell', 'customer', customerId, null, { giftId: row.rows[0].id, code, amount: d.amount });
    return row.rows[0].id;
  });
  const { rows } = await pool.query(`${GIFT_SQL} WHERE g.id = $1`, [id]);
  return giftView(rows[0]);
}

export async function lookupGift(code: string) {
  const normalized = code.trim().toUpperCase().replace(/\s+/g, '');
  if (normalized.length < 6) return null;
  const { rows } = await pool.query(
    `${GIFT_SQL} WHERE g.code = $1 AND g.status = 'active' AND g.balance > 0
       AND (g.expires_at IS NULL OR g.expires_at > now())`,
    [normalized],
  );
  return rows[0] ? giftView(rows[0]) : null;
}

/** Проданные сертификаты: действующие сверху; поиск по покупателю, «кому» или коду целиком */
export async function listGifts(q: string): Promise<SalonGiftSold[]> {
  const { rows } = await pool.query(
    `${GIFT_SQL}
     WHERE ($1 = '' OR c.name ILIKE '%' || $1 || '%' OR g.recipient_name ILIKE '%' || $1 || '%' OR g.code = upper($1))
     ORDER BY (g.status = 'active' AND g.balance > 0 AND (g.expires_at IS NULL OR g.expires_at > now())) DESC, g.sold_at DESC
     LIMIT 100`,
    [q.replace(/[%_\\]/g, '')],
  );
  return rows.map((r: Record<string, unknown>) => {
    const { id, code, amount, balance, buyerName, recipientName, expiresAt, soldAt } = giftView(r);
    return { id, codeEnd: code.slice(-3), amount, balance, buyerName, recipientName, expiresAt, soldAt, state: prepaidState(r, balance), refundAmount: num(r.refund_amount) };
  });
}

export async function cancelGift(id: number, d: z.infer<typeof cancelGiftSchema>, user: AuthUser) {
  await withTx(async (client) => {
    const { rows } = await client.query<{ status: string; balance: string; amount: string; buyer_customer_id: number | null }>(
      'SELECT status, balance, amount, buyer_customer_id FROM salon_gift_cards WHERE id = $1 FOR UPDATE',
      [id],
    );
    const g = rows[0];
    if (!g) throw new HttpError(404, 'Сертификат не найден');
    if (g.status !== 'active') throw new HttpError(409, 'Сертификат уже отменён', 'NOT_ACTIVE');
    const balance = num(g.balance);
    const refund = d.refund ?? balance;
    if (refund > balance) throw new HttpError(400, 'Вернуть можно только неиспользованный остаток', 'VALIDATION', 'refund');
    if (refund > 0) {
      const shift = await requireOpenShift(client);
      await payBack(client, { amount: refund, method: d.refundMethod, source: 'membership', ref: { type: 'salon_gift', id }, userId: user.id, shiftId: shift.id, note: 'Возврат за сертификат салона' });
    }
    await client.query(
      `UPDATE salon_gift_cards SET status = 'cancelled', balance = balance - $4, cancelled_by = $1, cancelled_at = now(), cancel_reason = $2, refund_amount = $3 WHERE id = $5`,
      [user.id, d.reason, refund, refund, id],
    );
    await audit(client, user.id, 'salon_gift.cancel', 'customer', g.buyer_customer_id, { balance }, { refund }, d.reason);
  });
  return { ok: true };
}

/** Списать с сертификата не больше остатка и не больше суммы, которую визит ещё должен. */
export async function applyGiftCard(db: Db, a: { giftId: number; amountDue: number }): Promise<{ amount: number; giftId: number }> {
  const { rows } = await db.query<{ id: number; status: string; balance: string; expires_at: Date | null }>(
    'SELECT id, status, balance, expires_at FROM salon_gift_cards WHERE id = $1 FOR UPDATE',
    [a.giftId],
  );
  const g = rows[0];
  if (!g || g.status !== 'active') throw new HttpError(400, 'Сертификат не найден или отменён', 'VALIDATION', 'giftCardId');
  if (g.expires_at && g.expires_at.getTime() < Date.now()) throw new HttpError(400, 'Срок сертификата вышел', 'GIFT_EXPIRED', 'giftCardId');
  const balance = num(g.balance);
  if (balance <= 0) throw new HttpError(400, 'На сертификате не осталось денег', 'GIFT_EMPTY', 'giftCardId');
  const amount = Math.min(balance, a.amountDue);
  if (amount <= 0) throw new HttpError(400, 'Сертификат нечего покрывать', 'VALIDATION', 'giftCardId');
  await db.query('UPDATE salon_gift_cards SET balance = balance - $2 WHERE id = $1', [g.id, amount]);
  return { amount, giftId: g.id };
}
