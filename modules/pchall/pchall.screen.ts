import type { AccessCtx, ActivityItem, ScreenModule } from '@/shared/screens';
import { formatUZS, plural } from '@/shared/format';

/** Кто видит зал и его деньги — как у функции rpc.pchall.overview */
const seesHall = (c: AccessCtx) => c.canAny('settings.manage', 'reports.view');
const HOW: Record<string, string> = { cash: 'наличными', card: 'картой', balance: 'с баланса' };
const paid = (r: ActivityItem) => (r.amount === null ? '' : `${formatUZS(r.amount)} ${HOW[r.method ?? ''] ?? ''}`.trim());

/**
 * ПК-зал: компьютеры клуба — не точки сайта, ими управляет приложение на самих ПК. Подключаемый модуль «ПК-зал»
 * (облачная часть и приложение — один продукт): включён — своя вкладка настроек (подключение кассы, цены, выручка).
 */
export const pchallScreen: ScreenModule = {
  module: 'pchall',
  settingsTabs: [
    {
      value: 'pchall',
      label: 'ПК-зал',
      order: 30,
      visible: (c) => c.hasModule('pchall') && c.canAny('settings.manage', 'reports.view'),
      load: () => import('./components/PcHallSettings.solid'),
    },
  ],
  // Пульт (глава 37): ПК-зал — главная панель; если у клуба есть и столы, главная — они, а ПК-зал — панель под показателями
  pult: {
    sells: true,
    main: { order: 20, when: (c, on) => on && seesHall(c) && !c.hasModule('stations'), tab: () => ({ label: 'ПК-зал' }), load: () => import('./components/PcHallPult.solid') },
    panels: [{ slot: 'top', order: 5, when: (c, on) => on && seesHall(c) && c.hasModule('stations'), load: () => import('./components/PcHallPult.solid') }],
    alerts: { order: 20, when: (c, on) => on && seesHall(c), load: () => import('./components/PcHallPultAlerts.solid') },
    money: (r, on) => ({ label: 'ПК-зал', value: r.directions.pcRevenue ?? 0, color: 'bg-primary', show: (r.directions.pcRevenue ?? 0) > 0 || on }),
  },
  activity: {
    pc_close: (r) => ({ title: 'ПК-зал', detail: [r.place, r.minutes ? `${r.minutes} мин` : '', paid(r), r.client].filter(Boolean).join(' · '), color: 'text-money-in' }),
    pc_topup: (r) => ({ title: 'Пополнение', detail: [r.client, paid(r)].filter(Boolean).join(' · '), color: 'text-money-in' }),
    pc_refund: (r) => ({ title: 'Возврат остатка', detail: [r.client, paid(r)].filter(Boolean).join(' · '), color: 'text-money-out' }),
  },
  // Деньги кассы приложения приходят в отчёты за период
  cashLines: [{ channel: 'pcHall', order: 90, label: 'ПК-зал (касса приложения)' }],
  report: {
    directions: {
      order: 30,
      lines: (r) => {
        const n = r.directions.pcSessionsCount ?? 0;
        return (r.directions.pcRevenue ?? 0) !== 0
          ? [{ key: 'pc', icon: 'pc', label: `ПК-зал — ${n} ${plural(n, 'сессия', 'сессии', 'сессий')}`, value: r.directions.pcRevenue, tone: 'in' }]
          : [];
      },
    },
  },
  audit: {
    actions: {
      'pchall.app.create': 'Касса ПК-зала добавлена',
      'pchall.app.code': 'Код подключения кассы ПК-зала',
      'pchall.app.rename': 'Касса ПК-зала переименована',
      'pchall.app.revoke': 'Касса ПК-зала отключена',
      'pchall.prices': 'Цены ПК-зала',
    },
    kinds: {
      club_app: { icon: 'pc', label: 'Касса ПК-зала', tone: 'accent' },
      pc_prices: { icon: 'tag', label: 'Цены ПК-зала', tone: 'accent' },
    },
  },
};
