export { numberingRoutes } from './numbering.routes.js';
/** Подключить ряд номеров документов (отрасль — в src/modules.ts) */
export { registerNumberSeries } from './numbering.series.js';
/** Следующий свободный номер ряда и проверка номера, введённого вручную — для сервисов отраслей */
export { checkManualNumber, nextNumber } from './numbering.service.js';
export type { NumberSeries } from './numbering.types.js';
