/** Раздел «salon»: что он отдаёт другим разделам. Страницы подключаются маршрутами напрямую (ленивая подгрузка). */
export { default as ClientHistory } from './components/ClientHistory';
export { default as OnlineBookingCard } from './components/OnlineBookingCard';
export * as salonApi from './salon.api';
export { type MasterEarning, type SalonMaster, type SalonService, type Visit } from './salon.types';
