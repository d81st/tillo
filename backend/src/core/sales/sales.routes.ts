import { withDefaults, type NativeRoutes } from '../../http/native.js';
import { checkoutRoutes } from './sales.checkout.routes.js';
import { listRoutes } from './sales.list.routes.js';
import { returnsRoutes } from './sales.returns.routes.js';

/** Продажи бара: чек, список и возврат. Пути /api/sales те же. Родные маршруты Fastify. */
export const salesRoutes: NativeRoutes = (root) => {
  const r = withDefaults(root, { module: 'bar' });
  checkoutRoutes(r);
  listRoutes(r);
  returnsRoutes(r);
};
