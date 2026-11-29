/** Раздел «plan»: что он отдаёт другим разделам. Страницы подключаются маршрутами напрямую (ленивая подгрузка). */
export { default as FloorPlanLive, type MapMode } from './components/FloorPlanLive';
export { stationView } from './components/station-view';
export { default as PlanEditor } from './components/PlanEditor';
export * as planApi from './plan.api';
export { type FloorPlan, type PlanFloor, type PlanPlacement } from './plan.types';
