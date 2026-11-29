import type { ScreenModule } from '../../shared/screens';

/** Кафе: зал, кухня, официанты; пречек и меню по QR — без меню приложения; повар и официант — сразу к своему */
export const cafeScreen: ScreenModule = {
  module: 'cafe',
  pages: [
    { path: '/cafe', load: () => import('./cafe.page'), module: 'cafe', perms: ['orders.manage', 'orders.pay', 'reports.view'], title: 'Зал' },
    { path: '/kitchen', load: () => import('./cafe.kitchen.page'), module: 'cafe', perms: ['kitchen.view', 'orders.manage', 'reports.view'], title: 'Кухня' },
    { path: '/waiters', load: () => import('./cafe.waiters.page'), module: 'cafe', perms: ['reports.view', 'orders.manage'], title: 'Официанты' },
    { path: '/print/order/:id', load: () => import('./cafe.print.page'), bare: true },
    { path: '/print/menu-qr', load: () => import('./cafe.qr.page'), bare: true },
    { path: '/m/:token', load: () => import('./cafe.menu.page'), bare: true, public: true },
  ],
  nav: [
    { to: '/cafe', label: 'Зал', icon: 'grid', module: 'cafe', perms: ['orders.manage', 'orders.pay', 'reports.view'], group: 'work', order: 20, tab: { order: 20 } },
    {
      to: '/kitchen',
      label: 'Кухня',
      icon: 'timer',
      module: 'cafe',
      perms: ['kitchen.view', 'orders.manage', 'reports.view'],
      group: 'work',
      order: 21,
      tab: { order: 21, perms: ['kitchen.view', 'orders.manage'], hideFor: ['owner', 'admin', 'operator'] },
    },
    { to: '/waiters', label: 'Официанты', icon: 'users', module: 'cafe', perms: ['reports.view', 'orders.manage'], group: 'work', order: 22 },
  ],
  home: (u) => (u.role === 'cook' ? '/kitchen' : u.role === 'waiter' ? '/cafe' : null),
  customerPerms: ['orders.pay'],
  settingsTabs: [
    { value: 'tables', label: 'Столы', order: 50, visible: (c) => c.canAny('tables.manage') && c.hasModule('cafe'), load: () => import('./components/TablesTab') },
  ],
  sellsWith: ['cafe'],
  // Размер, мясо, добавки — со своей ценой
  productActions: [
    {
      key: 'options',
      module: 'cafe',
      icon: 'tag',
      label: (p) => (p.options?.length ? `Варианты и добавки (${p.options.length})` : 'Варианты и добавки'),
      load: () => import('./components/DishOptions'),
    },
  ],
  cashLines: [{ channel: 'tips', order: 80, source: 'tip', label: 'Чаевые официантам (не выручка)', shiftLabel: 'Чаевые официантам', cashLabel: 'Чаевые официантам' }],
};
