import { Router } from 'express';
import { asyncHandler } from '../../../middleware/errors.js';
import { MONEY_PERMS, requirePerm } from '../../../middleware/auth.js';
import { sessionHistory } from './sessions.history.service.js';

export const historyRouter = Router();

// История сессий: пагинация, поиск, фильтры

historyRouter.get(
  '/',
  requirePerm(...MONEY_PERMS),
  asyncHandler(async (req, res) => {
    const q = req.query;
    res.json(await sessionHistory(q, req.user!));
  }),
);
