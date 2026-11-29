/** Раздел «account»: что он отдаёт другим разделам. Страницы подключаются маршрутами напрямую (ленивая подгрузка). */
export * as accountApi from './account.api';
export { type AccountOverview, type BusinessNumbers, type PlatformBusiness } from './account.types';
