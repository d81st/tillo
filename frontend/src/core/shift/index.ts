import type { PartLoader } from '../../shared/screens';

/** Раздел «shift»: что он отдаёт другим разделам. Страницы подключаются маршрутами напрямую (ленивая подгрузка). */
export { noteHead, noteMeta, noteText } from './shift.classes';
export { type Channel, type Handover } from './shift.types';
export * as shiftApi from './shift.api';
export { type PartFields, type ShiftSummary, type ShiftListRow } from './shift.types';

/** Окно «Открыть смену» для пульта на React: часть на Solid (мост islandOf) */
export const loadOpenShift: PartLoader<{ onClose: () => void; onDone: () => void }> = () =>
  Promise.all([import('../../solid/island'), import('./components/OpenShiftSheet.solid')]).then(([{ islandOf }, m]) => ({ default: islandOf(m.default, { nested: true }) }));
