import type { ScreenModule } from '../../../shared/screens';
import { formatUZS } from '../../../shared/format';
import { solidPage } from '../../../solid/page';

const PERMS = ['tournaments.manage', 'session.start', 'session.close', 'reports.view'] as const;

/** Турниры клуба */
export const tournamentsScreen: ScreenModule = {
  module: 'tournaments',
  pages: [{ path: '/tournaments', load: solidPage(() => import('./tournaments.page.solid')), module: 'stations', perms: [...PERMS], title: 'Турниры' }],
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
  staff: {
    perms: [
      { perm: 'tournaments.manage', label: 'Турниры', desc: 'Создавать турниры, записывать участников, строить сетку и вносить результаты', on: 'Вечером кассир проводит турнир по FIFA: записывает игроков, принимает взносы, вносит счёт матчей.', off: 'Турниры только смотрит — проводит администратор.', modules: ['stations'], group: 'Смены', groupOrder: 10, order: 60 },
    ],
  },
  audit: {
    actions: {
      'tournament.create': 'Новый турнир',
      'tournament.update': 'Турнир изменён',
      'tournament.schedule': 'Расписание турнира',
      'tournament.start': 'Турнир начат',
      'tournament.cancel': 'Турнир отменён',
      'tournament.fee': 'Взнос за турнир',
      'tournament.prize': 'Приз турнира',
      'tournament.result': 'Результат матча',
      'tournament.result_reset': 'Результат матча сброшен',
      'tournament.team_add': 'Участник турнира добавлен',
      'tournament.team_update': 'Участник турнира изменён',
      'tournament.team_withdraw': 'Участник снят с турнира',
    },
    kinds: {
      tournament: { icon: 'trophy', label: 'Турнир', tone: 'accent' },
    },
  },
};
