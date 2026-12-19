import { defineModule } from '../../apps/hub/src/catalog/manifest.js';

/** Доставка заказов магазина */
export const DELIVERY_MODULE = defineModule({
  key: 'delivery',
  kind: 'tool',
  label: 'Доставка',
  description: 'Курьер ведёт заказы магазина с адресом: готов, в пути, вручили',
  icon: 'truck',
  requires: ['shop'],
  permissions: [{ key: 'delivery.manage', roles: ['admin', 'operator'] }],
});
