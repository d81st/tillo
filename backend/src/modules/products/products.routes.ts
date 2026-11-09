import { Router } from 'express';
import { requireModule } from '../../core/modules.js';
import { authRequired } from '../../middleware/auth.js';
import { catalogRouter } from './products.catalog.routes.js';
import { stockRouter } from './products.stock.routes.js';
import { supplyRouter } from './products.supply.routes.js';
import { recipeRouter } from './products.recipe.routes.js';
import { countRouter } from './products.count.routes.js';


/** Товары бара: справочник, склад, приход от поставщика, техкарты блюд и ревизии. Пути /api/products те же. */
export const productsRouter = Router();
productsRouter.use(authRequired, requireModule('bar'));
productsRouter.use(catalogRouter);
productsRouter.use(stockRouter);
productsRouter.use(supplyRouter);
productsRouter.use(recipeRouter);
productsRouter.use(countRouter);
