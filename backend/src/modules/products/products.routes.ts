import { Router } from 'express';
import { requireModule } from '../../core/modules.js';
import { authRequired } from '../../middleware/auth.js';
import { catalogRouter } from './products.catalog.routes.js';
import { stockRouter } from './products.stock.routes.js';
import { supplyRouter } from './products.supply.routes.js';


/** Товары бара: справочник, склад и приход от поставщика. Пути /api/products те же. */
export const productsRouter = Router();
productsRouter.use(authRequired, requireModule('bar'));
productsRouter.use(catalogRouter);
productsRouter.use(stockRouter);
productsRouter.use(supplyRouter);
