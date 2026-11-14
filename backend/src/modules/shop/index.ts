export { shopRouter } from './shop.routes.js';
/** Заказы магазина читает и доставка */
export { shopOrderViews, type ShopOrderView } from './shop.views.js';
/** Заказы из Telegram-бота: каталог, заказ и отмена — бот вызывает их в контексте бизнеса */
export { cancelOnlineOrder, createOnlineOrder, onlineCatalog, onlineOrdersOf, type OnlineProduct } from './shop.online.service.js';
