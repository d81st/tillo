export { salonRouter } from './salon.routes.js';
/** Запись клиента через Telegram-бота */
export { bookOnline, cancelOnline } from './salon.online.js';
/** Свободное время мастеров — и для записи через Telegram */
export { freeSlots, mastersOnDate } from './salon.slots.js';
/** Часть отчёта модуля (подключение — src/modules.ts) */
export { salonReport } from './salon.report.js';
/** Раздел бота «Запись в салон» и напоминания о записи (подключение — src/modules.ts) */
export { salonBot, salonRemind } from './salon.telegram.js';
export { visitSaleHolder } from './salon.sale.js';
