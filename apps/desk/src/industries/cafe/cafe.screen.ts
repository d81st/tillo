import type { ScreenModule } from '../../shared/screens';
import { solidPage } from '../../solid/page';

/** Кафе: зал, кухня, официанты; пречек и меню по QR — без меню приложения; повар и официант — сразу к своему. Всё на Solid; редактор вариантов блюда — у «Бара» (React до его перевода) */
export const cafeScreen: ScreenModule = {
  module: 'cafe',
  pages: [
    { path: '/cafe', load: solidPage(() => import('./cafe.page.solid')), module: 'cafe', perms: ['orders.manage', 'orders.pay', 'reports.view'], title: 'Зал' },
    { path: '/kitchen', load: solidPage(() => import('./cafe.kitchen.page.solid')), module: 'cafe', perms: ['kitchen.view', 'orders.manage', 'reports.view'], title: 'Кухня' },
    { path: '/waiters', load: solidPage(() => import('./cafe.waiters.page.solid')), module: 'cafe', perms: ['reports.view', 'orders.manage'], title: 'Официанты' },
    { path: '/print/order/:id', load: solidPage(() => import('./cafe.print.page.solid')), bare: true },
    { path: '/print/menu-qr', load: solidPage(() => import('./cafe.qr.page.solid')), bare: true },
    { path: '/m/:token', load: solidPage(() => import('./cafe.menu.page.solid')), bare: true, public: true },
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
    { value: 'tables', label: 'Столы', order: 50, visible: (c) => c.canAny('tables.manage') && c.hasModule('cafe'), load: () => import('./components/TablesTab.solid') },
  ],
  sellsWith: ['cafe'],
  discounts: true,
  staff: {
    perms: [
      { perm: 'orders.manage', label: 'Заказы (официант)', desc: 'Открывать заказы на столы и с собой, добавлять блюда, отправлять на кухню, отмечать «подано»', on: 'Официант с телефона принимает заказ за столом 3 и отправляет его на кухню.', off: 'Заказы не принимает — только смотрит зал.', group: 'Кафе', groupOrder: 50, order: 10 },
      { perm: 'orders.pay', label: 'Счёт и оплата', desc: 'Принимать оплату заказа, отменять блюда, ушедшие на кухню', on: 'Официант сам закрывает счёт стола и принимает оплату.', off: 'Официант зовёт кассира — счёт закрывает тот, у кого право есть.', group: 'Кафе', groupOrder: 50, order: 20 },
      { perm: 'kitchen.view', label: 'Экран кухни (повар)', desc: 'Видеть заказы кухни, отмечать «готовлю» и «готово»', on: 'Повар видит новые блюда со звуком и отмечает «готово» — официант сразу знает.', off: 'Экран кухни недоступен.', group: 'Кафе', groupOrder: 50, order: 30 },
      { perm: 'tables.manage', label: 'Столы зала', desc: 'Добавлять и менять столы, процент обслуживания', on: 'Может добавить «Топчан 3» на террасе и поставить обслуживание 10%.', off: 'Столы и обслуживание не меняет.', group: 'Кафе', groupOrder: 50, order: 40 },
    ],
    roles: [
      { role: 'waiter', label: 'Официант' },
      { role: 'cook', label: 'Повар' },
    ],
  },
  // Размер, мясо, добавки — со своей ценой
  productActions: [
    {
      key: 'options',
      module: 'cafe',
      icon: 'tag',
      label: (p) => (p.options?.length ? `Варианты и добавки (${p.options.length})` : 'Варианты и добавки'),
      load: () => import('./components/DishOptions.solid'),
    },
  ],
  cashLines: [{ channel: 'tips', order: 80, source: 'tip', label: 'Чаевые официантам (не выручка)', shiftLabel: 'Чаевые официантам', cashLabel: 'Чаевые официантам' }],
  audit: {
    actions: {
      'cafe.menu_link_reset': 'Новая ссылка на меню по QR',
      'cafe.reservation_create': 'Бронь стола кафе',
      'cafe.reservation_update': 'Бронь стола изменена',
      'cafe.reservation_arrive': 'Гость пришёл по брони стола',
      'cafe.reservation_cancel': 'Бронь стола отменена',
      'cafe.tips_payout': 'Чаевые выданы официанту',
      'product.options': 'Добавки к блюду',
      'cafe.settings': 'Настройки кафе',
      'cafe.discount': 'Скидка на заказ',
      'cafe.item_cancel': 'Отмена позиции заказа',
      'cafe.order_cancel': 'Отмена заказа',
      'cafe.table_create': 'Новый стол',
    },
    kinds: {
      cafe_reservation: { icon: 'calendar', label: 'Бронь стола', tone: 'card' },
      cafe_order: { icon: 'receipt', label: 'Заказ', tone: 'card' },
      cafe_table: { icon: 'grid', label: 'Стол', tone: 'accent' },
    },
  },
};
