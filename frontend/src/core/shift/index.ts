/** Раздел «shift»: что он отдаёт другим разделам. Страницы подключаются маршрутами напрямую (ленивая подгрузка). */
export { default as OpenShiftSheet } from './components/OpenShiftSheet';
export { noteHead, noteMeta, noteText } from './components/ShiftHandover';
export { type Channel, type Handover } from './shift.types';
export * as shiftApi from './shift.api';
export { type PartFields, type ShiftSummary, type ShiftListRow } from './shift.types';
