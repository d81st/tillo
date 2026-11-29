export { hotelRouter } from './hotel.routes.js';
/** Заезд кнопкой «Я на месте» в Telegram */
export { guestCheckIn } from './hotel.checkin.js';
/** Часть отчёта модуля (подключение — src/modules.ts) */
export { hotelReport } from './hotel.report.js';
/** Раздел бота «Проживание» и напоминание о заезде (подключение — src/modules.ts) */
export { hotelBot, hotelArrival } from './hotel.telegram.js';
