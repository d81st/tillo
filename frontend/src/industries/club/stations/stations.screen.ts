import type { ScreenModule, SettingsCtx } from '../../../shared/screens';
import { signalTimeUp } from '../../../shared/summary';
import { formatDuration, formatUZS, zoneLabel } from '../../../shared/format';
import type { ClubReport } from './stations.report';
import type { Station } from './stations.types';
import * as stationsApi from './stations.api';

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
  sellsWith: ['stations'],
  cashLines: [{ channel: 'sessions', order: 10, module: 'stations', source: 'session', label: 'Сессии (время и бар на столе)', shiftLabel: 'Сессии' }],
  report: {
    directions: {
      order: 10,
      lines: (r: ClubReport, on) =>
        on
          ? r.directions.byZone.map((z) => ({
              key: `zone-${z.zone}`,
              icon: 'station' as const,
              label: `${r.directions.byZone.length > 1 || z.zone ? zoneLabel(z.zone) : 'Точки'} — ${z.sessionsCount} сесс.`,
              value: z.revenue,
              details: `kind=sessions&zone=${encodeURIComponent(z.zone)}`,
            }))
          : [],
    },
    debts: {
      order: 10,
      lines: (r: ClubReport, on) =>
        on ? [{ key: 'sessions', label: 'из сессий', value: r.debts.issuedFromSessions, tone: 'debt' as const, details: 'kind=debts&source=session', sub: true }] : [],
    },
    metrics: (r: ClubReport) => [
      { label: 'Средняя сессия', value: formatDuration(r.kpi.avgSessionMinutes) },
      { label: 'Загрузка точек', value: `${r.kpi.occupancyPct}%` },
    ],
    parts: [{ slot: 'main', order: 60, when: (r: ClubReport, on) => on && r.byStation.length > 0, load: () => import('./components/StationsReportCard') }],
    badge: (r: ClubReport) => `${r.kpi.sessionsCount} сесс.`,
    employeeSub: (e: { sessions: number }) => `${e.sessions} сесс. · `,
    csv: {
      debts: [['Из сессий', (r: ClubReport) => r.debts.issuedFromSessions]],
      days: [
        ['Сессий', (d: ClubReport['days'][number]) => d.sessionsCount],
        ['Минут', (d: ClubReport['days'][number]) => d.totalMinutes],
        ['Время', (d: ClubReport['days'][number]) => d.revenue],
      ],
      employees: [['Сессий', (e: { sessions: number }) => e.sessions]],
      rows: (r: ClubReport) => [[], ['Точка', 'Зона', 'Сессий', 'Минут', 'Выручка'], ...r.byStation.map((x) => [x.name, x.zone, x.sessionsCount, x.totalMinutes, x.revenue])],
    },
  },
  shift: {
    revenue: { order: 40, text: (s, on) => (on || s.timeRevenue ? `время ${formatUZS(s.timeRevenue)}` : null) },
    header: (s, on) => (on ? ` · ${s.sessionsCount} сесс. · ${formatDuration(s.totalMinutes)}` : null),
    pastSub: (r, on) => (on || r.sessionsCount ? ` · ${r.sessionsCount} сесс.` : null),
    pastRows: (r, on) => (on || r.sessionsCount ? [['Сессий', `${r.sessionsCount} · ${formatDuration(r.totalMinutes)}`]] : []),
    closeBlock: (s) =>
      s.activeSessions > 0 ? { text: `Идут активные сессии: ${s.activeSessions}. Закройте их перед сдачей смены.`, to: '/stations', button: 'К столам' } : null,
    openHint: 'Откройте смену, чтобы стартовать сессии и продавать. Касса начнёт считаться с этого момента.',
    report: { when: (s, on) => on || !!s.sessionsCount, load: () => import('./components/StationsShiftReport') },
  },
  customer: { sections: [{ order: 20, module: 'stations', load: () => import('./components/CustomerVisits') }] },
  pult: {
    sells: true,
    main: {
      order: 10,
      tab: (s) => ({ label: 'Столы', count: s ? `${s.stations.busy}/${s.stations.total}` : undefined }),
      load: () => import('./components/pult/StationsPultBoard'),
    },
    kpis: { order: 10, load: () => import('./components/pult/StationsPultKpis') },
    panels: [{ slot: 'lower', order: 10, load: () => import('./components/pult/StationsPultTimeline') }],
    alerts: { order: 10, load: () => import('./components/pult/StationsPultAlerts') },
    money: (r, on) => ({ label: 'Время', value: r.directions.timeRevenue ?? 0, color: 'bg-primary', show: (r.directions.timeRevenue ?? 0) > 0 || on }),
  },
  // Бар — на занятый стол: оплата при закрытии сессии
  saleHolders: [
    {
      type: 'session',
      module: 'stations',
      icon: 'grid',
      action: 'На стол',
      empty: 'Занятых столов нет — только в общую кассу.',
      list: async () =>
        (await stationsApi.listStations<Station[]>()).flatMap((s) =>
          s.activeSession ? [{ id: s.activeSession.id, label: `На стол «${s.name}»`, sub: 'оплата при закрытии', done: `Добавлено на ${s.name}` }] : [],
        ),
    },
  ],
};
