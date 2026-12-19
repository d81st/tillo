import { fn } from '@hub/kit';
import { z } from 'zod';
import { advanceDelivery, listDeliveries } from './delivery.service.js';

/**
 * Серверные функции доставки (учебник, глава 16): заказы интернет-магазина, оформленные с адресом.
 * Своего каталога и своей кассы у доставки нет — заказ ведёт магазин, курьер только двигает его до клиента.
 */
const delivery = fn.meta({ module: 'delivery', live: ['delivery'] });

export const deliveryFns = {
  /** Заказы с адресом, которые ещё не вручили */
  orders: delivery
    .meta({ perms: ['delivery.manage', 'shop.manage', 'reports.view'] })
    .route({ method: 'GET' })
    .handler(() => listDeliveries()),
  /** Следующий шаг: готов → у курьера → вручили (только оплаченный заказ); клиенту из бота — сообщение */
  advance: delivery
    .meta({ perms: ['delivery.manage'] })
    .input(z.object({ id: z.number().int().positive() }))
    .handler(({ input, context }) => advanceDelivery(input.id, context.user.id)),
};
