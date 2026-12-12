import type { ScreenModule } from '../../shared/screens';
import { solidPage } from '../../solid/page';

const PERMS = ['delivery.manage', 'shop.manage', 'reports.view'] as const;

/** Доставка заказов магазина */
export const deliveryScreen: ScreenModule = {
  module: 'delivery',
  pages: [{ path: '/delivery', load: solidPage(() => import('./delivery.page.solid')), module: 'delivery', perms: [...PERMS], title: 'Доставка' }],
  nav: [{ to: '/delivery', label: 'Доставка', icon: 'truck', module: 'delivery', perms: [...PERMS], group: 'work', order: 61 }],
  audit: {
    actions: {
      'delivery.advance': 'Статус доставки',
    },
  },
  staff: {
    perms: [
      { perm: 'delivery.manage', label: 'Доставка', desc: 'Отмечать заказ магазина: у курьера и вручили', on: 'Курьер забрал заказ — на экране доставки он «в пути», потом «вручили».', off: 'Статус доставки не меняет.', group: 'Магазин и доставка', groupOrder: 60, order: 30 },
    ],
  },
};
