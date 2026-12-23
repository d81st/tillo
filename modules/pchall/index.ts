/** Обмен с установленной кассой зала — адреса /api/club-app (подключение — src/server.ts) */
export { clubAppRoutes } from './pchall.device.js';
/** Он же — одним постоянным подключением (глава 42) */
export { clubAppSocket } from './pchall.live.device.js';
/** Часть отчёта модуля (подключение — src/modules.ts) */
export { pchallReport } from './pchall.report.js';
/** Чеки кассы зала — «чужая касса» для продаж сайта (подключение — src/modules.ts) */
export { pchallSaleKeeper } from './pchall.bar.service.js';
/** Условия баллов доверия (подключение — src/modules.ts) */
export { pchallTrust } from './pchall.trust.js';
/** За что платят сверх цены модуля — за каждый компьютер (подключение — src/modules.ts) */
export { pchallBillingUnit } from './pchall.billing.js';
// Демо ПК-клуба для переговоров (глава 34)
export { pchallDemo } from './pchall.demo.js';
/** Первые шаги нового бизнеса (подключение — src/modules.ts) */
export { pchallStart } from './pchall.start.js';
