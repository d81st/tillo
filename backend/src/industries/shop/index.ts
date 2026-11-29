export { shopRouter } from './shop.routes.js';
/** Заказы магазина читает и доставка */
export { shopOrderViews, type ShopOrderView } from './shop.views.js';
/** Заказы из Telegram-бота: каталог, заказ и отмена — бот вызывает их в контексте бизнеса */
export { cancelOnlineOrder, createOnlineOrder, onlineCatalog, onlineOrdersOf, type OnlineProduct } from './shop.online.service.js';
/** Сообщить клиенту в бот, что стало с его заказом (доставка — «в пути», «доставлен») */
export { notifyShopOrder } from './shop.telegram.js';
/** Раздел бота «Заказ из каталога» (подключение — src/modules.ts) */
export { shopBot } from './shop.telegram.js';
