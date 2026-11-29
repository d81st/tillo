import type { ScreenModule } from '../../shared/screens';

const PERMS = ['delivery.manage', 'shop.manage', 'reports.view'] as const;

/** Доставка заказов магазина */
export const deliveryScreen: ScreenModule = {
  module: 'delivery',
  pages: [{ path: '/delivery', load: () => import('./delivery.page'), module: 'delivery', perms: [...PERMS], title: 'Доставка' }],
  nav: [{ to: '/delivery', label: 'Доставка', icon: 'truck', module: 'delivery', perms: [...PERMS], group: 'work', order: 61 }],
};
