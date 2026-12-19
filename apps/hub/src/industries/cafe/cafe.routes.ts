import { withDefaults, type NativeRoutes } from '../../http/native.js';
import { kitchenRoutes } from './cafe.kitchen.routes.js';
import { ordersRoutes } from './cafe.orders.routes.js';
import { payRoutes } from './cafe.pay.routes.js';
import { settingsRoutes } from './cafe.settings.routes.js';
import { tablesRoutes } from './cafe.tables.routes.js';
import { reservationsRoutes } from './cafe.reservations.routes.js';
import { waitersRoutes } from './cafe.waiters.routes.js';
import { menuLinkRoutes } from './cafe.menu.routes.js';

/**
 * Кафе: зал со столами, заказы, экран кухни.
 * Позиция заказа: new (у официанта) → sent (на кухне) → cooking → ready → served; отмена после кухни — с причиной.
 * Оплата превращает заказ в обычную продажу: касса смены, списание склада, отчёты — как у продаж бара.
 * HTTP разложен по фичам; пути /api/cafe те же. Родные маршруты Fastify.
 */
export const cafeRoutes: NativeRoutes = (root) => {
  const r = withDefaults(root, { module: 'cafe' });
  tablesRoutes(r);
  ordersRoutes(r);
  kitchenRoutes(r);
  payRoutes(r);
  settingsRoutes(r);
  reservationsRoutes(r);
  waitersRoutes(r);
  menuLinkRoutes(r);
};
