import type { ScreenModule } from '../../../shared/screens';

const PERMS = ['tournaments.manage', 'session.start', 'session.close', 'reports.view'] as const;

/** Турниры клуба */
export const tournamentsScreen: ScreenModule = {
  module: 'tournaments',
  pages: [{ path: '/tournaments', load: () => import('./tournaments.page'), module: 'stations', perms: [...PERMS], title: 'Турниры' }],
  nav: [{ to: '/tournaments', label: 'Турниры', icon: 'trophy', module: 'stations', perms: [...PERMS], group: 'work', order: 100 }],
};
