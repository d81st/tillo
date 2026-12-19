import { defineModule } from '../../apps/hub/src/catalog/manifest.js';

/** Смены и касса (права смены — в ядре: деньги принимают и без модуля) */
export const SHIFTS_MODULE = defineModule({
  key: 'shifts',
  kind: 'tool',
  label: 'Смены и касса',
  description: 'Открытие и сдача смены, сверка наличных. Без модуля деньги принимаются без смены',
  icon: 'shift',
  requires: [],
  permissions: [],
});
