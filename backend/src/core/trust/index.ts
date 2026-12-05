export { trustRouter } from './trust.routes.js';
/** Подключить условие отрасли к подсчёту баллов (подключение — src/modules.ts) */
export { registerTrustSource, countByCustomer, offpeakSql, businessTz } from './trust.sources.js';
export type { TrustSource, TrustConfig, TrustRule } from './trust.types.js';
