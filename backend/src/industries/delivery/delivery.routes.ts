import type { NativeRoutes } from '../../http/native.js';
import { parseId } from '../../middleware/errors.js';
import { advanceDelivery, listDeliveries } from './delivery.service.js';

/**
 * Доставка ведёт заказы интернет-магазина, которые оформили с адресом.
 * Своего каталога и своей кассы у неё нет. Родные маршруты Fastify.
 */
export const deliveryRoutes: NativeRoutes = (r) => {
  r.get('/orders', { module: 'delivery', perms: ['delivery.manage', 'shop.manage', 'reports.view'] }, async () => listDeliveries());
  r.post('/orders/:id(^\\d+$)/advance', { module: 'delivery', perms: ['delivery.manage'] }, async (req) =>
    advanceDelivery(parseId((req.params as { id: string }).id), req.user!.id),
  );
};
