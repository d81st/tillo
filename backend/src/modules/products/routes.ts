import { Router } from 'express';
import { requireModule } from '../../lib/modules.js';
import { authRequired } from '../../middleware/auth.js';
import { catalogRouter } from './catalog.routes.js';
import { stockRouter } from './stock.routes.js';
import { supplyRouter } from './supply.routes.js';

export { UNITS, lineAmount, qtyText } from './model.js';

/** Товары бара: справочник, склад и приход от поставщика. Пути /api/products те же. */
export const productsRouter = Router();
productsRouter.use(authRequired, requireModule('bar'));
productsRouter.use(catalogRouter);
productsRouter.use(stockRouter);
productsRouter.use(supplyRouter);
