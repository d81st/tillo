import { z } from 'zod';
import { HttpError } from '../../middleware/errors.js';
import { audit } from '../../core/audit.js';
import { withTx, num, setReason } from '../../core/db.js';
import { getOpenShift } from '../../core/shift.js';
import { resolveCustomer } from '../../core/customers.js';
import { assertCanLend, resolveDueDate } from '../../core/credit.js';
import { todayInBusinessTz } from '../../core/clock.js';
import { config } from '../../config.js';
import { DEBT_ROWS } from './debts.sql.js';
import { correctDebtSchema, createDebtSchema } from './debts.posting.schema.js';
import type { AuthUser } from '../../middleware/auth.js';

export async function correctDebt(id: number, b: z.infer<typeof correctDebtSchema>, user: AuthUser) {
  const out = await withTx(async (client) => {
    const cur = await client.query(`SELECT x.* FROM (${DEBT_ROWS}) x WHERE x.id = $1`, [id]);
    const d = cur.rows[0];
    if (!d) throw new HttpError(404, 'Долг не найден');
    await client.query('SELECT id FROM debts WHERE id = $1 FOR UPDATE', [id]);
    const remaining = num(d.remaining);
    if (b.amount > remaining) throw new HttpError(400, `Можно уменьшить не больше остатка (${remaining})`, 'VALIDATION', 'amount');
    // Ошибку в только что записанном долге (сегодня, без оплат) исправляют свободно;
    // иначе уменьшение долга — то же списание и не больше лимита списаний сотрудника
    const createdToday = new Date(d.created_at).toLocaleDateString('sv-SE', { timeZone: config.businessTimezone }) === todayInBusinessTz();
    if (!(createdToday && num(d.paid) === 0 && num(d.written_off) === 0) && b.amount > user.writeoffLimit) {
      throw new HttpError(403, `Уменьшить долг больше вашего лимита списания (${user.writeoffLimit} сум) нельзя`, 'WRITEOFF_LIMIT', 'amount');
    }
    await setReason(client, b.reason);
    if (b.amount === num(d.amount)) await client.query('UPDATE debts SET voided_at = now() WHERE id = $1', [id]);
    else await client.query('UPDATE debts SET amount = amount - $1 WHERE id = $2', [b.amount, id]);
    await audit(client, user.id, 'debt.correct', 'debt', id, { amount: num(d.amount), remaining }, { cut: b.amount }, b.reason);
    return { remaining: remaining - b.amount };
  });
  return (out);
}

export async function createDebt(b: z.infer<typeof createDebtSchema>, user: AuthUser) {
  const out = await withTx(async (client) => {
    const customerId = (await resolveCustomer(client, b))!;
    const credit = await assertCanLend(client, user, customerId, b.amount, b.overrideReason);
    const shift = await getOpenShift(client);
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO debts (customer_id, amount, reason, due_date, source, shift_id, created_by)
       VALUES ($1, $2, $3, $4, 'manual', $5, $6) RETURNING id`,
      [customerId, b.amount, b.reason, resolveDueDate(user, credit.termDays, b.dueDate), shift?.id ?? null, user.id],
    );
    await audit(client, user.id, 'debt.create', 'debt', rows[0].id, null, { customerId, amount: b.amount, reason: b.reason });
    return { id: rows[0].id, customerId };
  });
  return (out);
}
