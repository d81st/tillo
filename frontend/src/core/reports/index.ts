/** Раздел «reports»: что он отдаёт другим разделам. Страницы подключаются маршрутами напрямую (ленивая подгрузка). */
export { DeltaPill, KpiCard, pctChange } from './components/KpiCard';
export * as reportsApi from './reports.api';
export { type Report } from './reports.types';
export { XLine } from './components/parts';
