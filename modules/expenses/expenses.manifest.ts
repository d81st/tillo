import { defineModule } from '../../apps/hub/src/catalog/manifest.js';

/** Расходы: закупки, зарплата, аренда — в отчётах и прибыли */
export const EXPENSES_MODULE = defineModule({
  key: 'expenses',
  kind: 'tool',
  label: 'Расходы',
  description: 'Закупки, зарплата, аренда — в отчётах и прибыли',
  icon: 'wallet',
  requires: [],
  permissions: [{ key: 'expenses.manage', roles: ['admin'] }],
});
