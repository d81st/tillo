import type { ScreenModule, SettingsCtx } from '../../../shared/screens';
import { signalTimeUp } from '../../../shared/summary';

const manageStations = (c: SettingsCtx) => c.canAny('stations.manage') && c.hasModule('stations');

/** Клуб: столы и история сессий; занятость зала в сводке, сигнал «время вышло» */
export const stationsScreen: ScreenModule = {
  module: 'stations',
  pages: [
    { path: '/stations', load: () => import('./stations.page'), module: 'stations', title: 'Столы' },
    { path: '/history', load: () => import('./stations.history.page'), module: 'stations', perms: ['session.start', 'session.close', 'session.void', 'reports.view'], title: 'История' },
  ],
  nav: [
    { to: '/stations', label: 'Столы', icon: 'grid', module: 'stations', group: 'work', order: 40, tab: { order: 40 } },
    { to: '/history', label: 'История', icon: 'history', module: 'stations', perms: ['session.start', 'session.close', 'session.void', 'reports.view'], group: 'work', order: 101 },
  ],
  badges: {
    '/stations': (s) =>
      s.stations.busy > 0 ? (s.stations.timeUp > 0 ? { n: s.stations.timeUp, tone: 'danger' } : { n: s.stations.busy, tone: 'accent' }) : null,
  },
  status: (s) =>
    s.stations.total > 0 ? { label: 'Зал занят', value: `${s.stations.busy}/${s.stations.total}`, progress: s.stations.busy / s.stations.total } : null,
  // Сигнал «время вышло» из сводки — подстраховка к локальному отсчёту на карточках
  onSummary: (s, notify) => s.timeUpSessions.forEach((t) => signalTimeUp(t.sessionId, t.stationName, notify)),
  settingsTabs: [
    { value: 'stations', label: 'Точки', order: 60, visible: manageStations, load: () => import('./components/StationsTab') },
    { value: 'plan', label: 'План зала', order: 61, visible: manageStations, load: () => import('../plan/components/PlanEditor') },
    { value: 'rates', label: 'Тарифы', order: 62, visible: manageStations, load: () => import('./components/RatesTab') },
  ],
  tabTitle: (s) => (s.timeUpSessions.length ? `⏰ ${s.timeUpSessions.map((u) => u.stationName).join(', ')}` : null),
};
