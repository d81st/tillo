import { Router } from 'express';
import { HttpError, asyncHandler, parseBody } from '../../../middleware/errors.js';
import { requirePerm } from '../../../middleware/auth.js';
import { startSchema, quoteSessionSchema } from './sessions.start.schema.js';
import { quoteSession, startSession } from './sessions.start.service.js';

export const startRouter = Router();

// Предпросчёт при выборе лимита: «2 часа = 60 000 сум, до 13:22» / «15 000 сум = 30 минут»

startRouter.post(
  '/quote',
  asyncHandler(async (req, res) => {
    const b = parseBody(
      quoteSessionSchema,
      req.body,
    );
    res.json(await quoteSession(b));
  }),
);

// Старт сессии на точке

startRouter.post(
  '/start',
  requirePerm('session.start'),
  asyncHandler(async (req, res) => {
    const b = parseBody(startSchema, req.body, 'Укажите точку');
    const user = req.user!;
    if (b.prepayPartial) {
      const part = (b.prepay?.payments ?? []).reduce((sum, x) => sum + x.amount, 0);
      if (b.prepay?.debt) throw new HttpError(400, 'Часть предоплаты — только наличными или картой', 'VALIDATION', 'prepay');
      if (part <= 0) throw new HttpError(400, 'Укажите, сколько клиент вносит сейчас', 'VALIDATION', 'prepay');
    }
    res.status(201).json(await startSession(b, user));
  }),
);
