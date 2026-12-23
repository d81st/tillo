/** Заказы магазина читает и доставка */
export { shopOrderViews } from './shop.views.js';
export type { ShopOrder } from './shop.types.js';
/** Заказы из Telegram-бота: каталог, заказ и отмена — бот вызывает их в контексте бизнеса */
/** Сообщить клиенту в бот, что стало с его заказом (доставка — «в пути», «доставлен») */
export { notifyShopOrder } from './shop.telegram.js';
/** Раздел бота «Заказ из каталога» (подключение — src/modules.ts) */
export { shopBot } from './shop.telegram.js';
/** Что делать, если чек этого дела удалили на кассе (подключение — src/modules.ts) */
export { shopSaleOrigin } from './shop.origin.js';
/** Первые шаги нового бизнеса (подключение — src/modules.ts) */
export { shopStart } from './shop.start.js';
