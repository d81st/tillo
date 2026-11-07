import { Router } from 'express';
import { z } from 'zod';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { isManager, requirePerm } from '../../middleware/auth.js';
import { audit } from '../../lib/audit.js';
import { withTx, num, setReason } from '../../lib/db.js';
import { getOpenShift } from '../../lib/shift.js';
import { customerRefSchema, resolveCustomer } from '../../lib/customers.js';
import { assertCanLend, resolveDueDate } from '../../lib/credit.js';
import { todayInClubTz } from '../../lib/clock.js';
import { config } from '../../config.js';
import { DEBT_ROWS } from './sql.js';

export const postingRouter = Router();

// Исправление ошибочного долга: только уменьшение, с причиной; в журнале — встречная запись
postingRouter.post(
  '/:id(\\d+)/correct',
  requirePerm('debts.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    if (!isManager(req.user)) throw new HttpError(403, 'Исправлять долг может только администратор или владелец', 'FORBIDDEN');
    const b = parseBody(
      z.object({
        amount: z.number().int().positive('Сумма должна быть больше нуля'),
        reason: z.string().trim().min(3, 'Укажите причину исправления').max(200),
      }),
      req.body,
    );
    const out = await withTx(async (client) => {
      const cur = await client.query(`SELECT x.* FROM (${DEBT_ROWS}) x WHERE x.id = $1`, [id]);
      const d = cur.rows[0];
      if (!d) throw new HttpError(404, 'Долг не найден');
      await client.query('SELECT id FROM debts WHERE id = $1 FOR UPDATE', [id]);
      const remaining = num(d.remaining);
      if (b.amount > remaining) throw new HttpError(400, `Можно уменьшить не больше остатка (${remaining})`, 'VALIDATION', 'amount');
      // Ошибку в только что записанном долге (сегодня, без оплат) исправляют свободно;
      // иначе уменьшение долга — то же списание и не больше лимита списаний сотрудника
      const createdToday = new Date(d.created_at).toLocaleDateString('sv-SE', { timeZone: config.clubTimezone }) === todayInClubTz();
      if (!(createdToday && num(d.paid) === 0 && num(d.written_off) === 0) && b.amount > req.user!.writeoffLimit) {
        throw new HttpError(403, `Уменьшить долг больше вашего лимита списания (${req.user!.writeoffLimit} сум) нельзя`, 'WRITEOFF_LIMIT', 'amount');
      }
      await setReason(client, b.reason);
      if (b.amount === num(d.amount)) await client.query('UPDATE debts SET voided_at = now() WHERE id = $1', [id]);
      else await client.query('UPDATE debts SET amount = amount - $1 WHERE id = $2', [b.amount, id]);
      await audit(client, req.user!.id, 'debt.correct', 'debt', id, { amount: num(d.amount), remaining }, { cut: b.amount }, b.reason);
      return { remaining: remaining - b.amount };
    });
    res.json(out);
  }),
);

// Новый долг вручную («под запись»)
postingRouter.post(
  '/',
  requirePerm('debts.manage'),
  asyncHandler(async (req, res) => {
    const b = parseBody(
      customerRefSchema.extend({
        amount: z.number().int().positive('Сумма должна быть больше нуля'),
        reason: z.string().trim().max(200).optional().default(''),
        dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        overrideReason: z.string().max(200).optional(),
      }),
      req.body,
    );
    const out = await withTx(async (client) => {
      const customerId = (await resolveCustomer(client, b))!;
      const credit = await assertCanLend(client, req.user!, customerId, b.amount, b.overrideReason);
      const shift = await getOpenShift(client);
      const { rows } = await client.query<{ id: number }>(
        `INSERT INTO debts (customer_id, amount, reason, due_date, source, shift_id, created_by)
         VALUES ($1, $2, $3, $4, 'manual', $5, $6) RETURNING id`,
        [customerId, b.amount, b.reason, resolveDueDate(req.user!, credit.termDays, b.dueDate), shift?.id ?? null, req.user!.id],
      );
      await audit(client, req.user!.id, 'debt.create', 'debt', rows[0].id, null, { customerId, amount: b.amount, reason: b.reason });
      return { id: rows[0].id, customerId };
    });
    res.status(201).json(out);
  }),
);
