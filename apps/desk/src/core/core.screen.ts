import { screens, type ScreenModule } from '../shared/screens';
import { solidPage } from '../solid/page';
import { productsList, salesList } from './bar/bar.data';
import { businessSettings } from './settings/settings.data';
import { customersList } from './customers/customers.data';
import { staffList } from './staff/staff.data';

const HIDE_STAFF = ['master', 'waiter', 'cook'] as const;

/** Разделы ядра: касса и бар, клиенты и деньги, управление (смена — modules/shifts/shifts.screen.ts) */
export const coreScreen: ScreenModule = {
  module: 'core',
  pages: [
    { path: '/bar', load: solidPage(() => import('./bar/bar.page.solid')), module: 'bar', title: 'Бар', prefetch: [productsList, salesList, businessSettings] },
    { path: '/stock-count', load: solidPage(() => import('./bar/bar.count.page.solid')), module: 'bar', perms: ['bar.sell', 'bar.manage'], title: 'Ревизия склада' },
    { path: '/reports', load: solidPage(() => import('./reports/reports.page.solid')), perms: ['reports.view'], title: 'Отчёты' },
    { path: '/debtors', load: solidPage(() => import('./debts/debts.page.solid')), module: 'debts', perms: ['debts.manage', 'reports.view'], title: 'Должники' },
    // Клиенты с долгами и историей — тем, кто работает с деньгами клиентов (права собираются из модулей, как на сервере)
    { path: '/customers', load: solidPage(() => import('./customers/customers.page.solid')), perms: () => screens().flatMap((s) => s.customerPerms ?? []), title: 'Клиенты', prefetch: [customersList] },
    { path: '/expenses', load: solidPage(() => import('@modules/expenses/expenses.page.solid')), module: 'expenses', perms: ['expenses.manage', 'reports.view'], title: 'Расходы' },
    { path: '/staff', load: solidPage(() => import('./staff/staff.page.solid')), perms: ['staff.manage'], title: 'Сотрудники', prefetch: [staffList] },
    { path: '/payroll', load: solidPage(() => import('@modules/payroll/payroll.page.solid')), perms: ['payroll.manage'], title: 'Зарплата' },
    { path: '/audit', load: solidPage(() => import('@modules/audit/audit.page.solid')), perms: ['audit.view'], title: 'Аудит' },
    { path: '/settings', load: solidPage(() => import('./settings/settings.page.solid')), title: 'Настройки' },
    { path: '/businesses', load: solidPage(() => import('./platform/platform.businesses.page.solid')), title: 'Все мои бизнесы' },
    { path: '/developers', load: solidPage(() => import('./api/api.docs.page.solid')), bare: true, public: true },
    { path: '/pay/test/:token', load: solidPage(() => import('./payments/payments.test.page.solid')), bare: true, public: true },
  ],
  nav: [
    { to: '/', label: 'Пульт', icon: 'home', hideFor: [...HIDE_STAFF], group: 'work', order: 10, tab: { order: 10 } },
    { to: '/bar', label: 'Бар', icon: 'cup', module: 'bar', hideFor: [...HIDE_STAFF], group: 'work', order: 50, tab: { order: 50 } },
    { to: '/debtors', label: 'Должники', icon: 'debt', perms: ['debts.manage', 'reports.view'], module: 'debts', group: 'money', order: 10, filler: 1 },
    { to: '/customers', label: 'Клиенты', icon: 'book', hideFor: [...HIDE_STAFF], group: 'money', order: 20, filler: 2 },
    { to: '/expenses', label: 'Расходы', icon: 'wallet', perms: ['expenses.manage', 'reports.view'], module: 'expenses', group: 'money', order: 30 },
    { to: '/reports', label: 'Отчёты', icon: 'chart', perms: ['reports.view'], group: 'money', order: 40, tab: { order: 1000 } },
    { to: '/businesses', label: 'Все мои бизнесы', icon: 'store', multi: true, group: 'money', order: 50 },
    { to: '/staff', label: 'Сотрудники', icon: 'users', perms: ['staff.manage'], group: 'manage', order: 10 },
    { to: '/payroll', label: 'Зарплата', icon: 'wallet', perms: ['payroll.manage'], group: 'manage', order: 20 },
    { to: '/audit', label: 'Аудит', icon: 'shield', perms: ['audit.view'], group: 'manage', order: 30 },
    { to: '/settings', label: 'Настройки', icon: 'settings', group: 'manage', order: 40 },
  ],
  customerPerms: ['session.start', 'session.close', 'bar.sell', 'debts.manage', 'debts.approve', 'reports.view', 'settings.manage'],
  // Продажи ядра принимают деньги, если включён бар
  sellsWith: ['bar'],
};
