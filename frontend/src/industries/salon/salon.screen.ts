import type { ScreenModule } from '../../shared/screens';

/** Салон: записи; мастер сразу попадает в свои записи */
export const salonScreen: ScreenModule = {
  module: 'salon',
  pages: [{ path: '/salon', load: () => import('./salon.page'), module: 'salon', title: 'Записи' }],
  nav: [{ to: '/salon', label: 'Записи', icon: 'scissors', module: 'salon', group: 'work', order: 30, tab: { order: 30 } }],
  home: (u) => (u.role === 'master' ? '/salon' : null),
  customerPerms: ['visits.manage', 'visits.pay'],
  settingsTabs: [
    { value: 'services', label: 'Услуги', order: 40, visible: (c) => c.canAny('services.manage') && c.hasModule('salon'), load: () => import('./components/ServicesTab') },
  ],
};
