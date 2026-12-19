import { defineModule } from '../../apps/hub/src/catalog/manifest.js';

/** Кафе: столы, заказы официантов, кухня */
export const CAFE_MODULE = defineModule({
  key: 'cafe',
  kind: 'direction',
  label: 'Кафе',
  description: 'Столы зала, заказы официантов, экран кухни, счёт через кассу смены',
  icon: 'cup',
  requires: ['bar'],
  permissions: [
    // Принимать заказы (официант), принимать оплату заказа, экран кухни (повар), столы зала
    { key: 'orders.manage', roles: ['admin', 'operator', 'waiter'] },
    { key: 'orders.pay', roles: ['admin', 'operator'] },
    { key: 'kitchen.view', roles: ['admin', 'cook'] },
    { key: 'tables.manage', roles: ['owner', 'admin'] },
  ],
});
