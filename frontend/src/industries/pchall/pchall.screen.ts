import type { ScreenModule } from '../../shared/screens';
import { plural } from '../../shared/format';

/**
 * ПК-зал: компьютеры клуба — не точки сайта, ими управляет приложение на самих ПК. У ПК-клуба — своя вкладка
 * настроек (от модуля «Точки» не зависит), у клуба с приставками — карточка в конце вкладки «Точки».
 */
export const pchallScreen: ScreenModule = {
  module: 'pchall',
  settingsTabs: [
    {
      value: 'pchall',
      label: 'ПК-зал',
      order: 30,
      visible: (c) => c.user?.industry === 'pc_club' && c.canAny('settings.manage', 'reports.view'),
      load: () => import('./components/PcHallSettings'),
    },
  ],
  settingsCards: [{ tab: 'stations', visible: (c) => c.user?.industry !== 'pc_club', load: () => import('./components/PcHallSettings') }],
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
};
