/** Раздел «payroll»: что он отдаёт другим разделам. Страницы подключаются маршрутами напрямую (ленивая подгрузка). */
export { default as MyPayCard } from './components/MyPayCard';
export * as payrollApi from './payroll.api';
export { type PayrollRow } from './payroll.types';
