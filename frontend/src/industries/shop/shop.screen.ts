import type { ScreenModule } from '../../shared/screens';

const PERMS = ['shop.manage', 'shop.pay', 'reports.view'] as const;

/** Магазин */
export const shopScreen: ScreenModule = {
  module: 'shop',
  pages: [{ path: '/shop', load: () => import('./shop.page'), module: 'shop', perms: [...PERMS], title: 'Магазин' }],
  nav: [{ to: '/shop', label: 'Магазин', icon: 'store', module: 'shop', perms: [...PERMS], group: 'work', order: 60, tab: { order: 60 } }],
  customerPerms: ['shop.manage', 'shop.pay'],
  sellsWith: ['shop'],
};
