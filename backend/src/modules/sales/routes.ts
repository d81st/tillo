import { Router } from 'express';
import { requireModule } from '../../lib/modules.js';
import { authRequired } from '../../middleware/auth.js';
import { checkoutRouter } from './checkout.routes.js';
import { listRouter } from './list.routes.js';
import { returnsRouter } from './returns.routes.js';

/** Продажи бара: чек, список и возврат. Пути /api/sales те же. */
export const salesRouter = Router();
salesRouter.use(authRequired, requireModule('bar'));
salesRouter.use(checkoutRouter);
salesRouter.use(listRouter);
salesRouter.use(returnsRouter);
