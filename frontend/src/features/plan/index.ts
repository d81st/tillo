/** Раздел «plan»: что он отдаёт другим разделам. Страницы подключаются маршрутами напрямую (ленивая подгрузка). */
export { default as FloorPlanLive, stationView, type MapMode } from './components/FloorPlanLive';
export { default as PlanEditor } from './components/PlanEditor';
export * as planApi from './plan.api';
