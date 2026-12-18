/** Раздел «bar»: что он отдаёт другим разделам. Страницы подключаются маршрутами напрямую (ленивая подгрузка). */
export * as barApi from './bar.api';
/** Состав из продуктов склада: техкарта блюда, материалы услуги салона */
export { recipeError, recipeTotal, type RecipeLine } from './recipe';
export { useBarCart, type CartItem } from './bar.cart';
export { canAdd } from './bar.cart.store';

