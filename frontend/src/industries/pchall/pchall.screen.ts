import type { ScreenModule } from '../../shared/screens';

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
};
