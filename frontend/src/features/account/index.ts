/** Раздел «account»: что он отдаёт другим разделам. Страницы подключаются маршрутами напрямую (ленивая подгрузка). */
export { type MethodLabel, type PayMethod, type Permission, type Role, type SessionMode, type StationIcon } from './account.types';
export * as accountApi from './account.api';
