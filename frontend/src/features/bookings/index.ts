/** Раздел «bookings»: что он отдаёт другим разделам. Страницы подключаются маршрутами напрямую (ленивая подгрузка). */
export { type Booking, type BookingStats } from './bookings.types';
export * as bookingsApi from './bookings.api';
