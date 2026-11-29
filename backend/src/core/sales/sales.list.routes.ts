import { Router } from 'express';
import { asyncHandler, parseId } from '../../middleware/errors.js';
import { can, MONEY_PERMS, requirePerm } from '../../middleware/auth.js';
import { sessionSales, deleteSale, listSales } from './sales.list.service.js';

export const listRouter = Router();

/** Список продаж: без права на отчёты — только за сегодня */

listRouter.get(
  '/',
  requirePerm(...MONEY_PERMS),
  asyncHandler(async (req, res) => {
    const q = req.query;
    res.json(
      await listSales({
        all: can(req.user, 'reports.view'),
        from: typeof q.from === 'string' ? q.from : null,
        to: typeof q.to === 'string' ? q.to : null,
        shiftId: q.shiftId ? Number(q.shiftId) : null,
        limit: Math.min(Math.max(Number(q.limit ?? 100) || 100, 1), 300),
      }),
    );
  }),
);

/** Товары, висящие на конкретной активной сессии */

listRouter.get(
  '/session/:sessionId(\\d+)',
  requirePerm(...MONEY_PERMS),
  asyncHandler(async (req, res) => {
    const sessionId = parseId(req.params.sessionId);
    res.json(await sessionSales(sessionId));
  }),
);

/** Удаление продажи: работник — только свою и в первые 5 минут, с правом session.void — любую в открытой смене */

listRouter.delete(
  '/:id(\\d+)',
  requirePerm('bar.sell', 'session.void'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const user = req.user!;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 200) : '';
    res.json(await deleteSale(id, user, reason));
  }),
);
