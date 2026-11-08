/** Раздел «shift»: что он отдаёт другим разделам. Страницы подключаются маршрутами напрямую (ленивая подгрузка). */
export { default as OpenShiftSheet } from './components/OpenShiftSheet';
export { noteHead, noteMeta, noteText } from './components/ShiftHandover';
export { type Channel } from './shift.types';
export * as shiftApi from './shift.api';
