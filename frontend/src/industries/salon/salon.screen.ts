import type { ScreenModule } from '../../shared/screens';
import { formatUZS, plural } from '../../shared/format';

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
  sellsWith: ['salon'],
  cashLines: [{ channel: 'services', order: 20, module: 'salon', label: 'Салон', cashLabel: 'Салон (услуги и товары визитов)' }],
  report: {
    directions: {
      order: 60,
      lines: (r) => {
        const n = r.directions.visitsCount ?? 0;
        return (r.directions.servicesRevenue ?? 0) > 0
          ? [{ key: 'services', icon: 'scissors', label: `Услуги салона — ${n} ${plural(n, 'визит', 'визита', 'визитов')}`, value: r.directions.servicesRevenue, tone: 'in' }]
          : [];
      },
    },
    parts: [{ slot: 'main', order: 80, load: () => import('./components/SalonMastersCard') }],
  },
  pult: {
    sells: true,
    panels: [{ slot: 'top', order: 10, when: (c, on) => on && c.canAny('visits.manage', 'visits.own'), load: () => import('./components/SalonPultPanel') }],
    money: (r) => ({ label: 'Услуги', value: r.directions.servicesRevenue ?? 0, color: 'bg-pause', show: (r.directions.servicesRevenue ?? 0) > 0 }),
  },
  shift: { revenue: { order: 30, text: (s) => (s.servicesRevenue ? `услуги ${formatUZS(s.servicesRevenue)}` : null) } },
  customer: {
    actions: [
      { key: 'color', module: 'salon', icon: 'camera', label: 'Краска и фото', sub: 'формула окрашивания и снимки', title: 'Краска и фото', load: () => import('./components/ClientHistory') },
    ],
  },
};
