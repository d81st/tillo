export { reportsRouter } from './reports.routes.js';
/** Сводка в шапке (app.ts) и цифры для других модулей: «Все мои бизнесы», смены, должники */
export { buildSummary } from './reports.service.js';
export { coreNumbers, outstandingDebts } from './reports.core.js';
export { periodCond, periodParams, SETTLED_SALES, type CoreNumbers, type ReportFilter } from './reports.filter.js';
/** Договор частей отчёта: модули отраслей приносят свои цифры и срезы (подключение — src/modules.ts) */
export { registerReportPart, reportParts } from './reports.parts.js';
export type { ReportPart, PartNumbers, ReportBuilder, SliceContext, ActivityContext, DetailOpts, DetailRow, PaymentRows } from './reports.parts.js';
