import { Router } from 'express';
import { z } from 'zod';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { audit } from '../../lib/audit.js';
import { withTx, num, setReason } from '../../lib/db.js';
import { requireOpenShift } from '../../lib/shift.js';
import { lockActiveDebts } from './sql.js';

export const paymentsRouter = Router();

// Приём оплаты долга: частично или полностью, метод обязателен (иначе кассы не сойдутся)
paymentsRouter.post(
  '/customers/:id(\\d+)/pay',
  requirePerm('debts.manage'),
  asyncHandler(async (req, res) => {
    const customerId = parseId(req.params.id);
    const b = parseBody(
      z.object({
        amount: z.number().int().positive('Сумма должна быть больше нуля'),
        method: z.enum(['cash', 'card'], { errorMap: () => ({ message: 'Выберите способ оплаты' }) }),
      }),
      req.body,
    );
    const out = await withTx(async (client) => {
      const shift = await requireOpenShift(client);
      const debts = await lockActiveDebts(client, customerId);
      const totalRemaining = debts.reduce((s, d) => s + d.remaining, 0);
      if (totalRemaining <= 0) throw new HttpError(400, 'У клиента нет активных долгов');
      if (b.amount > totalRemaining) {
        throw new HttpError(400, `Сумма больше остатка (${totalRemaining})`, 'VALIDATION', 'amount');
      }
      let left = b.amount;
      for (const d of debts) {
        if (left <= 0) break;
        const part = Math.min(left, d.remaining);
        await client.query(
          `INSERT INTO payments (created_by, shift_id, method, amount, source, debt_id) VALUES ($1, $2, $3, $4, 'debt', $5)`,
          [req.user!.id, shift.id, b.method, part, d.id],
        );
        left -= part;
      }
      return { paid: b.amount, remaining: totalRemaining - b.amount, closed: totalRemaining - b.amount === 0 };
    });
    res.json(out);
  }),
);

// Списать долг (вместо удаления): остаётся в истории и аудите; лимит у сотрудника
paymentsRouter.post(
  '/customers/:id(\\d+)/writeoff',
  requirePerm('debts.manage'),
  asyncHandler(async (req, res) => {
    const customerId = parseId(req.params.id);
    const b = parseBody(
      z.object({ reason: z.string().trim().min(2, 'Укажите причину списания').max(200), amount: z.number().int().positive().optional() }),
      req.body,
    );
    const user = req.user!;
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
    res.json(out);
  }),
);

// Отмена ошибочного погашения (в аудит)
paymentsRouter.post(
  '/payments/:id(\\d+)/void',
  requirePerm('session.void'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 200) : '';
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
      await audit(client, req.user!.id, 'debt.payment_void', 'payment', id, { amount: num(cur.rows[0].amount), method: cur.rows[0].method }, null, reason);
    });
    res.json({ ok: true });
  }),
);
