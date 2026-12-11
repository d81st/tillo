import { z } from 'zod';
import type { NativeRouter } from '../../http/native.js';
import { parseBody } from '../../middleware/errors.js';
import { can } from '../../middleware/auth.js';
import { dateQuery } from './cafe.reservations.schema.js';
import { payoutTips, waitersReport } from './cafe.waiters.service.js';

const payoutSchema = z.object({ userId: z.number().int().positive(), amount: z.number().int().min(1, 'Сумма — больше нуля').max(100_000_000) });

/** Отчёт по официантам: управляющему — все, официанту — только своя строка (сколько заработал чаевых) */
export function waitersRoutes(r: NativeRouter) {
  r.get('/waiters', { perms: ['reports.view', 'orders.manage'] }, async (req) => {
    const q = req.query as Record<string, unknown>;
    const from = parseBody(dateQuery, q.from, 'Укажите период');
    const to = parseBody(dateQuery, q.to, 'Укажите период');
    return waitersReport(from, to, can(req.user, 'reports.view') ? null : req.user!.id);
  });
  /** Выдать чаевые из кассы — кассир или администратор смены */
  r.post('/tips/payout', { perms: ['shift.close'] }, async (req) => {
    const d = parseBody(payoutSchema, req.body);
    return payoutTips(d.userId, d.amount, req.user!);
  });
}
