export { telegramRouter } from './telegram.routes.js';
/** Рассылки раз в 5 минут: запускает сервер при старте, тесты вызывают один такт */
export { registerTelegramTick, startTelegramScheduler, telegramTick } from './telegram.notify.js';
/** Салон сообщает клиенту об изменении записи */
export { notifyVisitChanged } from './telegram.booking.js';
/** Магазин сообщает клиенту из бота, что стало с его заказом */
export { notifyShopOrder } from './telegram.shop.js';
/** Низкоуровневая отправка в Telegram: настройка вебхука при старте, имя бота; подмена отправки — для тестов */
export { setTelegramSender, setupTelegram, telegramBotUsername, webhookSecret } from './telegram.api.js';
/** Сообщение по номерам телефонов тем, кто привязал номер в боте (учебный центр — родителям) */
export { notifyPhones, registerBotSection } from './telegram.bot.js';
export { escapeHtml } from './telegram.api.js';
