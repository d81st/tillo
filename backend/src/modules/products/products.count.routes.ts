import { Router } from 'express';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { ownerHandsOff } from './products.model.js';
import { countItemSchema, startCountSchema } from './products.count.schema.js';
import { cancelCount, finishCount, getCount, listCounts, setCountItem, startCount } from './products.count.service.js';

/**
 * Ревизия склада: считает кассир (право продавать) или администратор, проводит — администратор.
 * Владелец товар не двигает: смотрит ревизии и их итог, но не начинает и не проводит.
 */
export const countRouter = Router();

countRouter.get(
  '/counts',
  requirePerm('bar.sell', 'bar.manage'),
  asyncHandler(async (_req, res) => {
    res.json(await listCounts());
  }),
);

countRouter.post(
  '/counts',
  requirePerm('bar.sell', 'bar.manage'),
  ownerHandsOff,
  asyncHandler(async (req, res) => {
    res.status(201).json(await startCount(parseBody(startCountSchema, req.body), req.user!.id));
  }),
);

countRouter.get(
  '/counts/:id(\\d+)',
  requirePerm('bar.sell', 'bar.manage'),
  asyncHandler(async (req, res) => {
    res.json(await getCount(parseId(req.params.id)));
  }),
);

countRouter.put(
  '/counts/:id(\\d+)/items/:productId(\\d+)',
  requirePerm('bar.sell', 'bar.manage'),
  ownerHandsOff,
  asyncHandler(async (req, res) => {
    res.json(await setCountItem(parseId(req.params.id), parseId(req.params.productId), parseBody(countItemSchema, req.body), req.user!.id));
  }),
);

countRouter.post(
  '/counts/:id(\\d+)/finish',
  requirePerm('bar.manage'),
  ownerHandsOff,
  asyncHandler(async (req, res) => {
    res.json(await finishCount(parseId(req.params.id), req.user!.id));
  }),
);

countRouter.post(
  '/counts/:id(\\d+)/cancel',
  requirePerm('bar.manage'),
  ownerHandsOff,
  asyncHandler(async (req, res) => {
    res.json(await cancelCount(parseId(req.params.id), req.user!.id));
  }),
);
