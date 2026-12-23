/** Заезд кнопкой «Я на месте» в Telegram */
/** Часть отчёта модуля (подключение — src/modules.ts) */
export { hotelReport } from './hotel.report.js';
/** Раздел бота «Проживание» и напоминание о заезде (подключение — src/modules.ts) */
export { hotelBot, hotelArrival } from './hotel.telegram.js';
/** Что делать, если чек этого дела удалили на кассе (подключение — src/modules.ts) */
export { hotelSaleOrigin } from './hotel.origin.js';
/** Первые шаги нового бизнеса (подключение — src/modules.ts) */
export { hotelStart } from './hotel.start.js';
