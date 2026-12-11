import type { NativeRouter } from '../../http/native.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { payOrderSchema } from './cafe.pay.schema.js';
import { payOrder } from './cafe.pay.service.js';

/**
 * Оплата заказа (счёт): позиции без отменённых → продажа (sales + sale_items) со списанием склада,
 * скидка с правом и лимитом, оплата через общий расчёт (наличные / карта / в долг / частями).
 */
export function payRoutes(r: NativeRouter) {
  r.post('/orders/:id(^\\d+$)/pay', { perms: ['orders.pay'] }, async (req) => {
    const id = parseId((req.params as { id: string }).id);
    return payOrder(id, parseBody(payOrderSchema, req.body, 'Укажите способ оплаты'), req.user!);
  });
}
