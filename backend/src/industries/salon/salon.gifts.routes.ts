import { Router } from 'express';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { cancelGiftSchema, sellGiftSchema } from './salon.gifts.schema.js';
import { cancelGift, lookupGift, sellGift } from './salon.gifts.service.js';

/** Подарочный сертификат: сумма вперёд. Продаёт тот, кто принимает оплату. */
export const giftsRouter = Router();

giftsRouter.get(
  '/gifts/lookup',
  requirePerm('visits.pay', 'visits.manage'),
  asyncHandler(async (req, res) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const card = await lookupGift(code);
    if (!card) throw new HttpError(404, 'Сертификат не найден или уже использован');
    res.json(card);
  }),
);

giftsRouter.post(
  '/gifts/sell',
  requirePerm('visits.pay'),
  asyncHandler(async (req, res) => {
    res.status(201).json(await sellGift(parseBody(sellGiftSchema, req.body), req.user!));
  }),
);

giftsRouter.post(
  '/gifts/:id(\\d+)/cancel',
  requirePerm('visits.manage'),
  asyncHandler(async (req, res) => {
    res.json(await cancelGift(parseId(req.params.id), parseBody(cancelGiftSchema, req.body), req.user!));
  }),
);
