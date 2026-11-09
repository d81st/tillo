export { productsRouter } from './products.routes.js';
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
