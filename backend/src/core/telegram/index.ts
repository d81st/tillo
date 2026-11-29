export { telegramRouter } from './telegram.routes.js';
/** Рассылки раз в 5 минут: запускает сервер при старте, тесты вызывают один такт; модули подключают свои */
export { registerTelegramTick, startTelegramScheduler, telegramTick } from './telegram.notify.js';
/** Низкоуровневая отправка в Telegram: настройка вебхука при старте, имя бота; подмена отправки — для тестов */
export { setTelegramSender, setupTelegram, telegramBotUsername, webhookSecret, telegramEnabled, tg, escapeHtml } from './telegram.api.js';
/** Для разделов модулей: отправка клиенту (с пометкой «заблокировал бота»), меню клиента, ссылка клиента */
export { send, menuFor, getLink, updateLink, notifyPhones, type TelegramLink } from './telegram.bot.js';
/** Договор раздела бота: модуль приносит кнопки, команды, ссылку, нажатия и текст (подключение — src/modules.ts) */
export { registerBotSection, botSections, rememberPlace, placesOf, type BotSection, type DeepLink } from './telegram.sections.js';
/** Тревоги модулей владельцам (долгая сессия клуба) */
export { OWNER_KB, ownerAlertTargets } from './telegram.owner.js';
