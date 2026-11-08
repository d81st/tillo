import { Router } from 'express';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { todayInBusinessTz } from '../../core/clock.js';
import { markRemindedSchema } from './debts.calls.schema.js';
import { callList, markReminded } from './debts.calls.service.js';

export const callsRouter = Router();

// Кому позвонить: срок возврата наступил или прошёл (у долга без срока — дата долга + срок клуба)

callsRouter.get(
  '/calls',
  requirePerm('debts.manage', 'reports.view'),
  asyncHandler(async (_req, res) => {
    res.json(await callList());
  }),
);

// Отметка «напомнили» (звонок или SMS): видно в списке, когда напоминали в последний раз

callsRouter.post(
  '/customers/:id(\\d+)/reminded',
  requirePerm('debts.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { channel, outcome, promiseDate } = parseBody(
      markRemindedSchema,
      req.body ?? {},
    );
    if (outcome === 'promised' && !promiseDate) throw new HttpError(400, 'Укажите, к какой дате обещали вернуть', 'VALIDATION', 'promiseDate');
    if (promiseDate && promiseDate < todayInBusinessTz()) throw new HttpError(400, 'Дата обещания не может быть в прошлом', 'VALIDATION', 'promiseDate');
    res.json(await markReminded(id, channel, outcome, promiseDate, req.user!.id));
  }),
);
