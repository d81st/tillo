import type { ScreenModule, SettingsCtx } from '../../../shared/screens';
import { signalTimeUp } from '../../../shared/summary';
import { formatDate, formatDuration, formatUZS, zoneLabel } from '../../../shared/format';
import { activityPaid as paid } from '../../../shared/activity';
import type { ClubReport } from './stations.report';
import type { Station } from './stations.types';
import * as stationsApi from './stations.api';
import { solidPage } from '../../../solid/page';

const manageStations = (c: SettingsCtx) => c.canAny('stations.manage') && c.hasModule('stations');

/** Клуб: столы и история сессий; занятость зала в сводке, сигнал «время вышло» */
export const stationsScreen: ScreenModule = {
  module: 'stations',
  pages: [
    { path: '/stations', load: solidPage(() => import('./stations.page.solid')), module: 'stations', title: 'Столы' },
    { path: '/history', load: solidPage(() => import('./stations.history.page.solid')), module: 'stations', perms: ['session.start', 'session.close', 'session.void', 'reports.view'], title: 'История' },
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
    { value: 'stations', label: 'Точки', order: 60, visible: manageStations, load: () => import('./components/StationsTab.solid') },
    { value: 'plan', label: 'План зала', order: 61, visible: manageStations, load: () => import('../plan/components/PlanEditor.solid') },
    { value: 'rates', label: 'Тарифы', order: 62, visible: manageStations, load: () => import('./components/RatesTab.solid') },
  ],
  settingsCards: [{ tab: 'business', visible: (c) => c.hasModule('stations'), load: () => import('./components/StationsSettingsCard.solid') }],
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
    parts: [{ slot: 'main', order: 60, when: (r: ClubReport, on) => on && r.byStation.length > 0, load: () => import('./components/StationsReportCard.solid') }],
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
    report: { when: (s, on) => on || !!s.sessionsCount, load: () => import('./components/StationsShiftReport.solid') },
  },
  customer: {
    sections: [{ order: 20, module: 'stations', load: () => import('./components/CustomerVisits.solid') }],
    columns: [
      { key: 'visits', title: 'Визиты', align: 'right', width: '110px', value: (c) => (c.visits ? String(c.visits) : null) },
      { key: 'last', title: 'Был', width: '140px', value: (c) => (c.lastVisit ? formatDate(c.lastVisit) : null) },
    ],
    listSub: (c) => `${c.visits ? ` · визитов: ${c.visits}` : ''}${c.lastVisit ? ` · был ${formatDate(c.lastVisit)}` : ''}`,
    discount: { hint: 'Подставится при оплате сессии этого клиента' },
  },
  // Ночные тарифы считаются по часам работы клуба
  workHours: 'Часы работы нужны для ночных тарифов.',
  fastSummary: true,
  discounts: true,
  activity: {
    start: (r) => ({ title: 'Старт', detail: [r.place, r.minutes ? formatDuration(r.minutes) : 'без лимита', r.client].filter(Boolean).join(' · ') }),
    close: (r) => ({ title: 'Оплата', detail: [r.place, paid(r), r.client].filter(Boolean).join(' · '), color: 'text-money-in' }),
    cancel: (r) => ({ title: 'Отмена', detail: [r.place, r.client].filter(Boolean).join(' · '), color: 'text-money-out' }),
  },
  staff: {
    perms: [
      { perm: 'session.start', label: 'Старт сессий', desc: 'Запуск времени на точках, продление, пауза, перенос на другую точку', on: 'Гость пришёл — кассир сам запускает PS 5 на час, продлевает на 30 минут, ставит на паузу.', off: 'Кассир не может запустить время — только смотрит на табло. Запускает тот, у кого право есть.', group: 'Смены', groupOrder: 10, order: 10 },
      { perm: 'session.close', label: 'Закрытие и приём оплаты', desc: 'Завершать сессии и принимать деньги за игру', on: 'Гость уходит — кассир завершает время и принимает оплату наличными или картой.', off: 'Кассир не закроет сессию и не примет деньги — завершает другой сотрудник смены.', group: 'Смены', groupOrder: 10, order: 20 },
      { perm: 'stations.manage', label: 'Точки и тарифы', desc: 'Добавлять точки, менять цены и тарифы', on: 'Может добавить PS 5 №2 и поставить ночной тариф 20 000 в час.', off: 'Точки и цены за час не меняет.', group: 'Администрирование', groupOrder: 90, order: 10 },
    ], groupTitles: { 'Смены': 'Смены и сессии' } },
  pult: {
    sells: true,
    main: {
      order: 10,
      tab: (s) => ({ label: 'Столы', count: s ? `${s.stations.busy}/${s.stations.total}` : undefined }),
      // Доска на Solid внутри пульта на React — через мост (пульт переходит позже)
      load: () =>
        Promise.all([import('../../../solid/island'), import('./components/pult/StationsPultBoard.solid')]).then(([{ islandOf }, m]) => ({ default: islandOf(m.default, { nested: true }) })),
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
  audit: {
    actions: {
      'membership.plan_create': 'Новый вид абонемента',
      'membership.sell': 'Продан абонемент',
      'membership.cancel': 'Абонемент отменён',
      'session.membership': 'Сессия оплачена абонементом',
      'station.bulk_create': 'Добавлено несколько точек',
      'session.move': 'Перенос сессии',
      'session.cancel': 'Отмена сессии',
      'session.late_start': 'Старт с опозданием',
      'plan.update': 'План зала изменён',
      'session.amount_override': 'Изменение суммы сессии',
      'session.discount': 'Скидка',
      'session.emergency_stop': 'Аварийная остановка',
      'session.extend': 'Продление сессии',
      'session.unextend': 'Продление убрано',
      'session.early_finish': 'Досрочное завершение',
      'station.create': 'Новая точка',
      'station.rate_change': 'Изменение тарифа точки',
      'station.deactivate': 'Отключение точки',
      'station.delete': 'Удаление точки',
      'rate_plan.create': 'Новый тарифный план',
      'rate_plan.update': 'Изменение тарифного плана',
      'rate_plan.delete': 'Удаление тарифного плана',
      'package.create': 'Новый пакет',
      'package.update': 'Изменение пакета',
      'package.delete': 'Удаление пакета',
    },
    kinds: {
      session: { icon: 'timer', label: 'Сессия', tone: 'accent' },
      station: { icon: 'grid', label: 'Точка', tone: 'accent' },
      plan: { icon: 'map', label: 'План зала', tone: 'accent' },
      rate_plan: { icon: 'clock', label: 'Тариф', tone: 'accent' },
      package: { icon: 'gift', label: 'Пакет', tone: 'accent' },
    },
    filters: [
      { value: 'session', label: 'Сессии', order: 10 },
      { value: 'station', label: 'Точки', order: 70 },
    ],
  },
};
