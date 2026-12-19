/** Раздел «customers»: что он отдаёт другим разделам. Страницы подключаются маршрутами напрямую (ленивая подгрузка). */
export { type CreditHistory, type CustomerRef } from './customers.types';
export * as customersApi from './customers.api';
export { type CustomerDetail } from './customers.types';
