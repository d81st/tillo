import type { ScreenModule } from '@/shared/screens';
import { solidPage } from '@/solid/page';
import { currentShift, shiftHistory } from './shifts.data';

/**
 * Экран «Смены» (учебник, глава 10): страница, пункт меню и части пульта. Пульт — ядро и про смену не знает:
 * панель «Смена» (team) и полосу «Смена не открыта» (banner) приносит модуль. Файл экранный — сервер его не проверяет.
 */
export const shiftsScreen: ScreenModule = {
  module: 'shifts',
  pages: [{ path: '/shift', load: solidPage(() => import('./shifts.page.solid')), module: 'shifts', title: 'Смена', prefetch: [currentShift, shiftHistory] }],
  nav: [{ to: '/shift', label: 'Смена', icon: 'shift', module: 'shifts', hideFor: ['master', 'waiter', 'cook'], group: 'work', order: 90, tab: { order: 90 } }],
  shift: { open: () => import('./components/ShiftOpener.solid') },
  pult: {
    alerts: { order: 10, when: (c, on) => on && c.can('shift.confirm'), load: () => import('./components/ShiftPultAlerts.solid') },
    team: { order: 10, load: () => import('./components/ShiftPultTeam.solid') },
    banner: { order: 10, when: (c, on) => on && c.can('shift.open'), load: () => import('./components/ShiftPultBanner.solid') },
  },
};
