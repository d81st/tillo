export { numberingRoutes } from './numbering.routes.js';
/** Подключить ряд номеров документов (отрасль — в src/modules.ts) */
export { registerNumberSeries } from './numbering.series.js';
/** Следующий свободный номер ряда и проверка номера, введённого вручную — для сервисов отраслей */
export { checkManualNumber, getNumberingConfig, nextNumber } from './numbering.service.js';
export type { NumberInfo } from './numbering.service.js';
export type { NumberSeries, NumberingConfig, NumberingView } from './numbering.types.js';
