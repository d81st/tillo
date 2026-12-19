import { defineModule } from '../../apps/hub/src/catalog/manifest.js';

/** Интернет-магазин: заказы из каталога, самовывоз или доставка */
export const SHOP_MODULE = defineModule({
  key: 'shop',
  kind: 'direction',
  label: 'Интернет-магазин',
  description: 'Заказы из каталога: самовывоз или доставка. Оплата идёт в общую кассу',
  icon: 'store',
  requires: ['bar'],
  permissions: [
    { key: 'shop.manage', roles: ['admin', 'operator'] },
    { key: 'shop.pay', roles: ['admin', 'operator'] },
  ],
});
