/** Раздел «bar»: что он отдаёт другим разделам. Страницы подключаются маршрутами напрямую (ленивая подгрузка). */
export { default as ShopTools } from './components/ShopTools';
export { default as AddItemsSheet } from './components/AddItemsSheet';
export { default as ProductBrowser } from './components/ProductBrowser';
export { default as QuickPos } from './components/QuickPos';
export { default as WeightSheet } from './components/WeightSheet';
export * as barApi from './bar.api';
/** Состав из продуктов склада: техкарта блюда, материалы услуги салона */
export { default as RecipeEditor, recipeError, recipeTotal, type RecipeLine } from './components/RecipeEditor';
export { canAdd, useBarCart, type CartItem } from './bar.cart';
