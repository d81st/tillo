/** Раздел «customers»: что он отдаёт другим разделам. Страницы подключаются маршрутами напрямую (ленивая подгрузка). */
export { default as CustomerCard } from './components/CustomerCard';
export { default as CustomerPicker, emptyCustomer, type CustomerValue } from './components/CustomerPicker';
export { type CreditHistory, type CustomerRef, type TrustStatus } from './customers.types';
export * as customersApi from './customers.api';
