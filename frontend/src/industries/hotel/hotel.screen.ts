import type { ScreenModule } from '../../shared/screens';

const PERMS = ['hotel.manage', 'hotel.pay', 'reports.view'] as const;

/** Гостиница */
export const hotelScreen: ScreenModule = {
  module: 'hotel',
  pages: [{ path: '/hotel', load: () => import('./hotel.page'), module: 'hotel', perms: [...PERMS], title: 'Гостиница' }],
  nav: [{ to: '/hotel', label: 'Гостиница', icon: 'moon', module: 'hotel', perms: [...PERMS], group: 'work', order: 70, tab: { order: 70 } }],
  customerPerms: ['hotel.manage', 'hotel.pay'],
};
