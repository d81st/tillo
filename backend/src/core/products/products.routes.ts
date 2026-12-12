import { withDefaults, type NativeRoutes } from '../../http/native.js';
import { catalogRoutes } from './products.catalog.routes.js';
import { stockRoutes } from './products.stock.routes.js';
import { supplyRoutes } from './products.supply.routes.js';
import { recipeRoutes } from './products.recipe.routes.js';
import { countRoutes } from './products.count.routes.js';

/** Товары бара: справочник, склад, приход от поставщика, техкарты блюд и ревизии. Пути /api/products те же. Родные маршруты Fastify. */
export const productsRoutes: NativeRoutes = (root) => {
  const r = withDefaults(root, { module: 'bar' });
  catalogRoutes(r);
  stockRoutes(r);
  supplyRoutes(r);
  recipeRoutes(r);
  countRoutes(r);
};
