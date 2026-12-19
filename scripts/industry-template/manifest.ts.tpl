import { defineModule } from '../../apps/hub/src/catalog/manifest.js';

/** __LABEL__: заготовка отрасли — записи с клиентом, суммой, статусом и оплатой в общую кассу */
export const __UPPER___MODULE = defineModule({
  key: '__KEY__',
  kind: 'direction',
  label: '__LABEL__',
  description: '__LABEL__: записи, статусы и оплата в общую кассу',
  icon: '__ICON__',
  requires: [],
  permissions: [
    { key: '__KEY__.manage', roles: ['owner', 'admin', 'operator'] },
    { key: '__KEY__.pay', roles: ['admin', 'operator'] },
  ],
});
