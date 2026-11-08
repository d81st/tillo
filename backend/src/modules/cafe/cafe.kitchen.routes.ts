import { Router } from 'express';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { setItemStatusSchema } from './cafe.kitchen.schema.js';
import { setItemStatus, kitchenQueue } from './cafe.kitchen.service.js';

export const kitchenRouter = Router();

// Статус позиции: повар — «готовлю» и «готово»; официант — «подано» (напитки — сразу, без кухни)

kitchenRouter.post(
  '/items/:itemId(\\d+)/status',
  requirePerm('kitchen.view', 'orders.manage'),
  asyncHandler(async (req, res) => {
    const itemId = parseId(req.params.itemId);
    const { status } = parseBody(setItemStatusSchema, req.body);
    const user = req.user!;
    res.json(await setItemStatus(itemId, status, user));
  }),
);

// Экран кухни: что готовить (по порядку отправки) и что готово, но ещё не забрали

kitchenRouter.get(
  '/kitchen',
  // Владелец и отчёты — только просмотр экрана кухни
  requirePerm('kitchen.view', 'orders.manage', 'reports.view'),
  asyncHandler(async (_req, res) => {
    res.json(await kitchenQueue());
  }),
);
