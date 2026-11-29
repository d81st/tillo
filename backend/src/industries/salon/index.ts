export { salonRouter } from './salon.routes.js';
/** Запись клиента через Telegram-бота */
export { bookOnline, cancelOnline } from './salon.online.js';
/** Свободное время мастеров — и для записи через Telegram */
export { freeSlots, mastersOnDate } from './salon.slots.js';
/** Часть отчёта модуля (подключение — src/modules.ts) */
export { salonReport } from './salon.report.js';
