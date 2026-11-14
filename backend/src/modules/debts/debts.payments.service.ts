import { z } from 'zod';
import { HttpError } from '../../middleware/errors.js';
import { audit } from '../../core/audit.js';
import { num, setReason, withTx } from '../../core/db.js';
import { requireOpenShift } from '../../core/shift.js';
import { queueDebtPaymentReceipt, queueDebtPaymentVoid } from '../../core/fiscal.js';
import { lockActiveDebts } from './debts.sql.js';
import { payDebtSchema, writeOffDebtSchema } from './debts.payments.schema.js';
import type { AuthUser } from '../../middleware/auth.js';

export async function payDebt(customerId: number, b: z.infer<typeof payDebtSchema>, userId: number) {
  const out = await withTx(async (client) => {
    const shift = await requireOpenShift(client);
    const debts = await lockActiveDebts(client, customerId);
    const totalRemaining = debts.reduce((s, d) => s + d.remaining, 0);
    if (totalRemaining <= 0) throw new HttpError(400, 'У клиента нет активных долгов');
    if (b.amount > totalRemaining) {
      throw new HttpError(400, `Сумма больше остатка (${totalRemaining})`, 'VALIDATION', 'amount');
    }
    let left = b.amount;
    const paymentIds: number[] = [];
    for (const d of debts) {
      if (left <= 0) break;
      const part = Math.min(left, d.remaining);
      const p = await client.query<{ id: number }>(
        `INSERT INTO payments (created_by, shift_id, method, amount, source, debt_id) VALUES ($1, $2, $3, $4, 'debt', $5) RETURNING id`,
        [userId, shift.id, b.method, part, d.id],
      );
      paymentIds.push(p.rows[0].id);
      left -= part;
    }
    // Долг в чек продажи не входил — чек на эти деньги пробивается сейчас, один на всё погашение
    await queueDebtPaymentReceipt(client, { paymentIds, method: b.method, amount: b.amount, userId });
    return { paid: b.amount, remaining: totalRemaining - b.amount, closed: totalRemaining - b.amount === 0 };
  });
  return (out);
}

export async function writeOffDebt(customerId: number, b: z.infer<typeof writeOffDebtSchema>, user: AuthUser) {
  const out = await withTx(async (client) => {
    const debts = await lockActiveDebts(client, customerId);
    const totalRemaining = debts.reduce((s, d) => s + d.remaining, 0);
    if (totalRemaining <= 0) throw new HttpError(400, 'У клиента нет активных долгов');
    const amount = Math.min(b.amount ?? totalRemaining, totalRemaining);
    if (amount > user.writeoffLimit) {
      throw new HttpError(403, `Ваш лимит списания — ${user.writeoffLimit} сум`, 'WRITEOFF_LIMIT');
    }
    let left = amount;
    for (const d of debts) {
      if (left <= 0) break;
      const part = Math.min(left, d.remaining);
      await client.query(
        `UPDATE debts SET written_off = written_off + $1, written_off_reason = $2, written_off_by = $3, written_off_at = now()
         WHERE id = $4`,
        [part, b.reason, user.id, d.id],
      );
      left -= part;
    }
    await audit(client, user.id, 'debt.writeoff', 'customer', customerId, { remaining: totalRemaining }, { writtenOff: amount }, b.reason);
    return { writtenOff: amount, remaining: totalRemaining - amount };
  });
  return (out);
}

/** Отмена оплаты долга: только пока смена не сдана; долг снова растёт */
export async function voidPayment(id: number, reason: string, userId: number) {
  await withTx(async (client) => {
    const cur = await client.query(
      `SELECT p.amount, p.method, p.debt_id, sh.status AS shift_status FROM payments p
       LEFT JOIN shifts sh ON sh.id = p.shift_id
       WHERE p.id = $1 AND p.source = 'debt' AND p.voided_at IS NULL FOR UPDATE OF p`,
      [id],
    );
    if (!cur.rows[0]) throw new HttpError(404, 'Платёж не найден');
    if (cur.rows[0].shift_status && cur.rows[0].shift_status !== 'open') {
      throw new HttpError(400, 'Платёж уже вошёл в сданную смену');
    }
    await setReason(client, reason ? `Оплата отменена: ${reason}` : 'Оплата отменена');
    await client.query('UPDATE payments SET voided_at = now() WHERE id = $1', [id]);
    await queueDebtPaymentVoid(client, { paymentId: id, amount: num(cur.rows[0].amount), method: cur.rows[0].method, userId });
    await audit(client, userId, 'debt.payment_void', 'payment', id, { amount: num(cur.rows[0].amount), method: cur.rows[0].method }, null, reason);
  });
  return { ok: true };
}
