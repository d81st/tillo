import { Router } from 'express';
import { HttpError, asyncHandler, parseBody, parseId } from '../../../middleware/errors.js';
import { isManager, requirePerm } from '../../../middleware/auth.js';
import { notOwner } from './sessions.context.js';
import { closeSchema } from './sessions.close.schema.js';
import { closeSession, cancelSession } from './sessions.close.service.js';

export const closeRouter = Router();

// Закрытие сессии с оплатой: сумма считается на сервере в одной транзакции

closeRouter.post(
  '/:id(\\d+)/close',
  requirePerm('session.close'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(closeSchema, req.body, 'Укажите способ оплаты');
    const user = req.user!;

    if (b.amountFinal !== undefined && !isManager(user)) {
      throw new HttpError(403, 'Изменить сумму может только администратор', 'FORBIDDEN', 'amountFinal');
    }
    // Владелец сессии не закрывает (аварийной остановки владельцем больше нет)
    if (user.role === 'owner') throw new HttpError(403, 'Владелец не ведёт игры — это делают администратор и кассиры смены', 'OWNER_NO_SESSIONS');
    res.json(await closeSession(id, b, user));
  }),
);

// Отмена сессии (ошибочный старт): работник — в первые 5 минут, с правом session.void — всегда

closeRouter.post(
  '/:id(\\d+)/cancel',
  notOwner,
  requirePerm('session.start', 'session.void'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const user = req.user!;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 200) : '';
    res.json(await cancelSession(id, user, reason));
  }),
);
