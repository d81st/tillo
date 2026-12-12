import type { ScreenModule } from '../../shared/screens';
import { plural } from '../../shared/format';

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
