import { Router } from 'express';
import { requireModule } from '../../lib/modules.js';
import { authRequired } from '../../middleware/auth.js';
import { kitchenRouter } from './kitchen.routes.js';
import { ordersRouter } from './orders.routes.js';
import { payRouter } from './pay.routes.js';
import { settingsRouter } from './settings.routes.js';
import { tablesRouter } from './tables.routes.js';

export { serviceFor } from './settings.routes.js';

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
