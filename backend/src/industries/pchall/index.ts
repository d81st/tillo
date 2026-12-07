export { pcHallRouter, clubAppRouter } from './pchall.routes.js';
/** Часть отчёта модуля (подключение — src/modules.ts) */
export { pchallReport } from './pchall.report.js';
/** Чеки кассы зала — «чужая касса» для продаж сайта (подключение — src/modules.ts) */
export { pchallSaleKeeper } from './pchall.bar.service.js';
/** Описание модуля для каталога */
export { PCHALL_MODULE } from './pchall.manifest.js';
/** Условия баллов доверия (подключение — src/modules.ts) */
export { pchallTrust } from './pchall.trust.js';
/** За что платят сверх цены модуля — за каждый компьютер (подключение — src/modules.ts) */
export { pchallBillingUnit } from './pchall.billing.js';
