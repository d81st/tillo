import type { PartLoader } from '../../shared/screens';

/** Раздел «bar»: что он отдаёт другим разделам. Страницы подключаются маршрутами напрямую (ленивая подгрузка). */
export * as barApi from './bar.api';
/** Состав из продуктов склада: техкарта блюда, материалы услуги салона */
export { recipeError, recipeTotal, type RecipeLine } from './recipe';
export { useBarCart, type CartItem } from './bar.cart';
export { canAdd } from './bar.cart.store';

/** Быстрая продажа для пульта на React: часть на Solid внутри страницы на React (мост islandOf) */
export const loadQuickPos: PartLoader<{ onSold?: () => void }> = () =>
  Promise.all([import('../../solid/island'), import('./components/QuickPos.solid')]).then(([{ islandOf }, m]) => ({ default: islandOf(m.default, { nested: true }) }));
