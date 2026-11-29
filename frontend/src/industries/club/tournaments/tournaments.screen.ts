import type { ScreenModule } from '../../../shared/screens';
import { formatUZS } from '../../../shared/format';

const PERMS = ['tournaments.manage', 'session.start', 'session.close', 'reports.view'] as const;

/** Турниры клуба */
export const tournamentsScreen: ScreenModule = {
  module: 'tournaments',
  pages: [{ path: '/tournaments', load: () => import('./tournaments.page'), module: 'stations', perms: [...PERMS], title: 'Турниры' }],
  nav: [{ to: '/tournaments', label: 'Турниры', icon: 'trophy', module: 'stations', perms: [...PERMS], group: 'work', order: 100 }],
  cashLines: [{ channel: 'tournaments', order: 60, source: 'tournament', label: 'Взносы за турниры' }],
  report: {
    directions: {
      order: 50,
      lines: (r) =>
        (r.directions.tournamentRevenue ?? 0) !== 0
          ? [{ key: 'tournaments', icon: 'trophy', label: 'Турниры — взносы', value: r.directions.tournamentRevenue, details: 'kind=payments&source=tournament' }]
          : [],
    },
  },
  shift: { revenue: { order: 20, text: (s) => (s.tournamentRevenue ? `турниры ${formatUZS(s.tournamentRevenue)}` : null) } },
};
