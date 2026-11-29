import type { ScreenModule } from '../../shared/screens';
import { formatUZS, plural } from '../../shared/format';

const PERMS = ['hotel.manage', 'hotel.pay', 'reports.view'] as const;

/** Гостиница */
export const hotelScreen: ScreenModule = {
  module: 'hotel',
  pages: [{ path: '/hotel', load: () => import('./hotel.page'), module: 'hotel', perms: [...PERMS], title: 'Гостиница' }],
  nav: [{ to: '/hotel', label: 'Гостиница', icon: 'moon', module: 'hotel', perms: [...PERMS], group: 'work', order: 70, tab: { order: 70 } }],
  customerPerms: ['hotel.manage', 'hotel.pay'],
  sellsWith: ['hotel'],
  cashLines: [{ channel: 'rooms', order: 40, source: 'stay', label: 'Номера, доплата при выезде' }],
  report: {
    directions: {
      order: 20,
      lines: (r) => {
        const n = r.directions.staysCount ?? 0;
        return (r.directions.roomsRevenue ?? 0) > 0
          ? [{ key: 'rooms', icon: 'moon', label: `Номера — ${n} ${plural(n, 'выезд', 'выезда', 'выездов')}`, value: r.directions.roomsRevenue, tone: 'in' }]
          : [];
      },
    },
  },
  pult: { money: (r) => ({ label: 'Номера', value: r.directions.roomsRevenue ?? 0, color: 'bg-[var(--muted)]', show: (r.directions.roomsRevenue ?? 0) > 0 }) },
  shift: { revenue: { order: 10, text: (s) => (s.roomsRevenue ? `номера ${formatUZS(s.roomsRevenue)}` : null) } },
};
