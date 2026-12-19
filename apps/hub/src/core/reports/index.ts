export { reportsRoutes, summaryRoutes } from './reports.routes.js';
/** Цифры сводки для других модулей: «Все мои бизнесы», смены, должники */
export { buildSummary } from './reports.service.js';
export { coreNumbers, outstandingDebts } from './reports.core.js';
/** Деньги смены: отчёт за смену, сводка в шапке, модуль «Смены» */
export { loadShift, shiftFilter, shiftSummary, type ShiftRow } from './reports.shift.js';
export { periodCond, periodParams, SETTLED_SALES, type CoreNumbers, type ReportFilter } from './reports.filter.js';
/** Договор частей отчёта: модули отраслей приносят свои цифры и срезы (подключение — src/modules.ts) */
export { registerReportPart, reportParts } from './reports.parts.js';
export type { ReportPart, PartNumbers, ReportBuilder, SliceContext, ActivityContext, DetailOpts, DetailRow, PaymentRows } from './reports.parts.js';
