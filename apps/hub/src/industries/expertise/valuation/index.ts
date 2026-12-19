/**
 * Оценка автомобиля: формулы MBS-15, УТС, работы по нормам времени, итоги заключения и малые справочники.
 * ЕДИНСТВЕННЫЙ исходник для сервера и экрана: экран подключает эту папку по псевдониму `@expertise-valuation`.
 * Поэтому здесь только чистый код: без базы, без Node, без чужих модулей (следит `valuation.pure.test.ts`).
 * Сборник норм времени (большой) — `valuation.server.ts`, только для сервера.
 */
export * from './valuation.mbs15.js';
export * from './valuation.works.js';
export * from './valuation.tqy.js';
export * from './valuation.norms.js';
export * from './valuation.totals.js';
export * from './valuation.details.js';
export * from './valuation.data.js';
export * from './valuation.types.js';
export * from './valuation.completeness.js';
export * from './valuation.ids.js';
export * from './valuation.explain.js';
export * from './valuation.models.js';
