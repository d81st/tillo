import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, parseBody } from '../../middleware/errors.js';
import { can, requirePerm } from '../../middleware/auth.js';
import { dateQuery } from './cafe.reservations.schema.js';
import { payoutTips, waitersReport } from './cafe.waiters.service.js';

/** Отчёт по официантам: управляющему — все, официанту — только своя строка (сколько заработал чаевых) */
export const waitersRouter = Router();

waitersRouter.get(
  '/waiters',
  requirePerm('reports.view', 'orders.manage'),
  asyncHandler(async (req, res) => {
    const from = parseBody(dateQuery, req.query.from, 'Укажите период');
    const to = parseBody(dateQuery, req.query.to, 'Укажите период');
    res.json(await waitersReport(from, to, can(req.user, 'reports.view') ? null : req.user!.id));
  }),
);

const payoutSchema = z.object({ userId: z.number().int().positive(), amount: z.number().int().min(1, 'Сумма — больше нуля').max(100_000_000) });
/** Выдать чаевые из кассы — кассир или администратор смены */
waitersRouter.post(
  '/tips/payout',
  requirePerm('shift.close'),
  asyncHandler(async (req, res) => {
    const d = parseBody(payoutSchema, req.body);
    res.json(await payoutTips(d.userId, d.amount, req.user!));
  }),
);
