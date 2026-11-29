import { Router } from 'express';
import { requireModule } from '../../core/lib/modules.js';
import { asyncHandler, parseId } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { advanceDelivery, listDeliveries } from './delivery.service.js';

/**
 * Доставка ведёт заказы интернет-магазина, которые оформили с адресом.
 * Своего каталога и своей кассы у неё нет.
 */
export const deliveryRouter = Router();
deliveryRouter.use(authRequired, requireModule('delivery'));

deliveryRouter.get(
  '/orders',
  requirePerm('delivery.manage', 'shop.manage', 'reports.view'),
  asyncHandler(async (_req, res) => {
    res.json(await listDeliveries());
  }),
);

deliveryRouter.post(
  '/orders/:id(\\d+)/advance',
  requirePerm('delivery.manage'),
  asyncHandler(async (req, res) => {
    res.json(await advanceDelivery(parseId(req.params.id), req.user!.id));
  }),
);
