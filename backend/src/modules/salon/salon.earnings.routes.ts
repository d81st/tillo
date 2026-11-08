import { Router } from 'express';
import { asyncHandler } from '../../middleware/errors.js';
import { assertPerm, can } from '../../middleware/auth.js';
import { canAll } from './salon.access.js';
import { masterEarnings } from './salon.earnings.service.js';

export const earningsRouter = Router();

// Сколько мастер заработал: процент от оплаченных услуг за период. Мастер видит только себя

earningsRouter.get(
  '/earnings',
  asyncHandler(async (req, res) => {
    const user = req.user!;
    const all = can(user, 'reports.view') || canAll(user);
    if (!all) assertPerm(user, 'visits.own', 'Недостаточно прав для этого действия');
    const from = typeof req.query.from === 'string' ? req.query.from : null;
    const to = typeof req.query.to === 'string' ? req.query.to : null;
    res.json(await masterEarnings(user, all, from, to));
  }),
);
