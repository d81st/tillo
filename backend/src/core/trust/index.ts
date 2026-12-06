export { trustRouter } from './trust.routes.js';
/** Подключить условие отрасли к подсчёту баллов (подключение — src/modules.ts) */
export { registerTrustSource, countByCustomer, offpeakSql, businessTz } from './trust.sources.js';
export type { TrustSource, TrustConfig, TrustRule } from './trust.types.js';
/** Подсчёт баллов и уровней — для отраслей, которые от уровня клиента зависят (постоплата ПК-зала) */
export { computeTrust } from './trust.service.js';
export { getTrustConfig, levelOf } from './trust.config.js';
