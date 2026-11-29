import { Router } from 'express';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { payOrderSchema } from './cafe.pay.schema.js';
import { payOrder } from './cafe.pay.service.js';

export const payRouter = Router();

/**
 * Оплата заказа (счёт): позиции без отменённых → продажа (sales + sale_items) со списанием склада,
 * скидка с правом и лимитом, оплата через общий расчёт (наличные / карта / в долг / частями).
 */

payRouter.post(
  '/orders/:id(\\d+)/pay',
  requirePerm('orders.pay'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(
      payOrderSchema,
      req.body,
      'Укажите способ оплаты',
    );
    const user = req.user!;
    res.json(await payOrder(id, b, user));
  }),
);
