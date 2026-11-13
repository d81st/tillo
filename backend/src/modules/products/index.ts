export { productsRouter } from './products.routes.js';
/** Общий каталог группы бизнесов: сверка при включении и снятие связи */
export { syncGroupCatalog, unlinkGroupCatalog } from './products.group.js';
/** Сумма строки и подпись количества (штуки или вес) — общие для кассы, кафе и смены */
export { lineAmount, qtyText } from './products.model.js';
/** Продажа со склада: товары и блюда по техкартам — касса, кафе, магазин, мини-бар гостиницы */
export {
  assertForSale,
  assertIngredients,
  assertSellable,
  loadForSale,
  lockIngredients,
  recipeCost,
  restoreSaleStock,
  takeIngredients,
  takeStock,
  type RecipeLine,
  type SaleProduct,
} from './products.selling.js';
