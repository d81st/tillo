/** Раздел «bar»: что он отдаёт другим разделам. Страницы подключаются маршрутами напрямую (ленивая подгрузка). */
export { default as AddItemsSheet } from './components/AddItemsSheet';
export { default as ProductBrowser } from './components/ProductBrowser';
export { default as QuickPos } from './components/QuickPos';
export { default as WeightSheet } from './components/WeightSheet';
export * as barApi from './bar.api';
export { canAdd, useBarCart, type CartItem } from './bar.cart';
