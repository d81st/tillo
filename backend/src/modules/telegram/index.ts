export { telegramRouter } from './telegram.routes.js';
/** Рассылки раз в 5 минут: запускает сервер при старте, тесты вызывают один такт */
export { startTelegramScheduler, telegramTick } from './telegram.notify.js';
/** Салон сообщает клиенту об изменении записи */
export { notifyVisitChanged } from './telegram.booking.js';
/** Низкоуровневая отправка в Telegram: настройка вебхука при старте, имя бота; подмена отправки — для тестов */
export { setTelegramSender, setupTelegram, telegramBotUsername, webhookSecret } from './telegram.api.js';
