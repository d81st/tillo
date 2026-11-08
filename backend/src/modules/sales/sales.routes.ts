import { Router } from 'express';
import { requireModule } from '../../core/modules.js';
import { authRequired } from '../../middleware/auth.js';
import { checkoutRouter } from './sales.checkout.routes.js';
import { listRouter } from './sales.list.routes.js';
import { returnsRouter } from './sales.returns.routes.js';

/** Продажи бара: чек, список и возврат. Пути /api/sales те же. */
export const salesRouter = Router();
salesRouter.use(authRequired, requireModule('bar'));
salesRouter.use(checkoutRouter);
salesRouter.use(listRouter);
salesRouter.use(returnsRouter);
