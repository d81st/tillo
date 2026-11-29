import { Router } from 'express';
import { requireModule } from '../../core/lib/modules.js';
import { authRequired } from '../../middleware/auth.js';
import { kitchenRouter } from './cafe.kitchen.routes.js';
import { ordersRouter } from './cafe.orders.routes.js';
import { payRouter } from './cafe.pay.routes.js';
import { settingsRouter } from './cafe.settings.routes.js';
import { tablesRouter } from './cafe.tables.routes.js';
import { reservationsRouter } from './cafe.reservations.routes.js';
import { waitersRouter } from './cafe.waiters.routes.js';
import { menuLinkRouter } from './cafe.menu.routes.js';


/**
 * Кафе: зал со столами, заказы, экран кухни.
 * Позиция заказа: new (у официанта) → sent (на кухне) → cooking → ready → served; отмена после кухни — с причиной.
 * Оплата превращает заказ в обычную продажу: касса смены, списание склада, отчёты — как у продаж бара.
 * HTTP разложен по фичам; пути /api/cafe те же.
 */
export const cafeRouter = Router();
cafeRouter.use(authRequired, requireModule('cafe'));
cafeRouter.use(tablesRouter);
cafeRouter.use(ordersRouter);
cafeRouter.use(kitchenRouter);
cafeRouter.use(payRouter);
cafeRouter.use(settingsRouter);
cafeRouter.use(reservationsRouter);
cafeRouter.use(waitersRouter);
cafeRouter.use(menuLinkRouter);
