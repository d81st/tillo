export { productsRouter } from './products.routes.js';
/** Сумма строки и подпись количества (штуки или вес) — общие для кассы, кафе и смены */
export { lineAmount, qtyText } from './products.model.js';
/** Продажа со склада: товары и блюда по техкартам — касса, кафе, магазин, мини-бар гостиницы */
export { assertForSale, assertSellable, loadForSale, restoreSaleStock, takeStock, type SaleProduct } from './products.selling.js';
