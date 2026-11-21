import { NavLink } from 'react-router-dom';
import { Icon, type IconName } from '../shared/icons';
import { formatNumber } from '../shared/format';
import type { ModuleKey, Permission, Role } from '../shared/types';
import { cn } from '@/lib/utils';

export interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  perms?: Permission[];
  module?: ModuleKey;
  /** Не показывать этим ролям (мастеру салона пульт не нужен) */
  hideFor?: Role[];
  /** Только если у входа несколько бизнесов */
  multi?: boolean;
}

export const TABS: NavItem[] = [
  { to: '/', label: 'Пульт', icon: 'home', hideFor: ['master', 'waiter', 'cook'] },
  { to: '/cafe', label: 'Зал', icon: 'grid', module: 'cafe', perms: ['orders.manage', 'orders.pay', 'reports.view'] },
  { to: '/kitchen', label: 'Кухня', icon: 'timer', module: 'cafe', perms: ['kitchen.view', 'orders.manage'], hideFor: ['owner', 'admin', 'operator'] },
  { to: '/salon', label: 'Записи', icon: 'scissors', module: 'salon' },
  { to: '/stations', label: 'Столы', icon: 'grid', module: 'stations' },
  { to: '/bar', label: 'Бар', icon: 'cup', module: 'bar', hideFor: ['master', 'waiter', 'cook'] },
  { to: '/shop', label: 'Магазин', icon: 'store', module: 'shop', perms: ['shop.manage', 'shop.pay', 'reports.view'] },
  { to: '/hotel', label: 'Гостиница', icon: 'moon', module: 'hotel', perms: ['hotel.manage', 'hotel.pay', 'reports.view'] },
  { to: '/school', label: 'Учёба', icon: 'book', module: 'school', perms: ['school.manage', 'school.pay', 'school.own', 'reports.view'] },
  { to: '/shift', label: 'Смена', icon: 'shift', module: 'shifts', hideFor: ['master', 'waiter', 'cook'] },
  { to: '/reports', label: 'Отчёты', icon: 'chart', perms: ['reports.view'] },
];

/** Если модулей мало, нижняя панель добирается разделами про долги и клиентов */
export const TAB_FILLERS: NavItem[] = [
  { to: '/debtors', label: 'Должники', icon: 'debt', perms: ['debts.manage', 'reports.view'], module: 'debts' },
  { to: '/customers', label: 'Клиенты', icon: 'book', hideFor: ['master', 'waiter', 'cook'] },
];

/** Все разделы по группам: боковое меню на компьютере и выдвижное меню на телефоне */
export const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: 'Работа',
    items: [
      { to: '/', label: 'Пульт', icon: 'home', hideFor: ['master', 'waiter', 'cook'] },
      { to: '/cafe', label: 'Зал', icon: 'grid', module: 'cafe', perms: ['orders.manage', 'orders.pay', 'reports.view'] },
      { to: '/kitchen', label: 'Кухня', icon: 'timer', module: 'cafe', perms: ['kitchen.view', 'orders.manage', 'reports.view'] },
      { to: '/waiters', label: 'Официанты', icon: 'users', module: 'cafe', perms: ['reports.view', 'orders.manage'] },
      { to: '/salon', label: 'Записи', icon: 'scissors', module: 'salon' },
      { to: '/stations', label: 'Столы', icon: 'grid', module: 'stations' },
      { to: '/bookings', label: 'Брони', icon: 'calendar', module: 'bookings' },
      { to: '/bar', label: 'Бар', icon: 'cup', module: 'bar', hideFor: ['master', 'waiter', 'cook'] },
      { to: '/shop', label: 'Магазин', icon: 'store', module: 'shop', perms: ['shop.manage', 'shop.pay', 'reports.view'] },
      { to: '/delivery', label: 'Доставка', icon: 'truck', module: 'delivery', perms: ['delivery.manage', 'shop.manage', 'reports.view'] },
      { to: '/hotel', label: 'Гостиница', icon: 'moon', module: 'hotel', perms: ['hotel.manage', 'hotel.pay', 'reports.view'] },
      { to: '/school', label: 'Учебный центр', icon: 'book', module: 'school', perms: ['school.manage', 'school.pay', 'school.own', 'reports.view'] },
      { to: '/shift', label: 'Смена', icon: 'shift', module: 'shifts', hideFor: ['master', 'waiter', 'cook'] },
      { to: '/tournaments', label: 'Турниры', icon: 'trophy', module: 'stations', perms: ['tournaments.manage', 'session.start', 'session.close', 'reports.view'] },
      { to: '/history', label: 'История', icon: 'history', module: 'stations', perms: ['session.start', 'session.close', 'session.void', 'reports.view'] },
    ],
  },
  {
    title: 'Клиенты и деньги',
    items: [
      { to: '/debtors', label: 'Должники', icon: 'debt', perms: ['debts.manage', 'reports.view'], module: 'debts' },
      { to: '/customers', label: 'Клиенты', icon: 'book', hideFor: ['master', 'waiter', 'cook'] },
      { to: '/expenses', label: 'Расходы', icon: 'wallet', perms: ['expenses.manage', 'reports.view'], module: 'expenses' },
      { to: '/reports', label: 'Отчёты', icon: 'chart', perms: ['reports.view'] },
      { to: '/businesses', label: 'Все мои бизнесы', icon: 'store', multi: true },
    ],
  },
  {
    title: 'Управление',
    items: [
      { to: '/staff', label: 'Сотрудники', icon: 'users', perms: ['staff.manage'] },
      { to: '/payroll', label: 'Зарплата', icon: 'wallet', perms: ['payroll.manage'] },
      { to: '/audit', label: 'Аудит', icon: 'shield', perms: ['audit.view'] },
      { to: '/settings', label: 'Настройки', icon: 'settings' },
    ],
  },
];

/** Широкий экран: вместо нижних вкладок — боковое меню, его сворачивает кнопка «☰» */
export const menuItem = 'flex min-h-[52px] items-center gap-3 rounded-md px-3 text-left font-medium active:bg-surface-2 disabled:opacity-45';

export const DESKTOP_QUERY = '(min-width: 1024px)';
export const SIDE_KEY = 'tillo_sidebar_collapsed';

/** Число на значке раздела: сколько ждёт внимания */
export const tabBadge =
  'absolute -top-1.5 -right-3 grid h-[18px] min-w-[18px] place-items-center rounded-full border-2 border-card px-[5px] text-[11px] font-bold text-white';
export const BADGE_TONE: Record<string, string> = {
  danger: 'bg-money-out',
  warning: 'bg-money-debt text-[#1b1300] in-data-[theme=light]:text-white',
  accent: 'bg-primary',
};
/** Пункт меню: активный — подсвечен и отмечен светящейся полоской слева */
export const navLink = [
  'relative flex min-h-12 items-center gap-3 rounded-md px-3 font-medium text-foreground no-underline [transition:background_0.15s,color_0.15s]',
  "[&.active]:bg-[var(--accent-soft)] [&.active]:text-primary [&.active]:before:absolute [&.active]:before:top-2.5 [&.active]:before:bottom-2.5 [&.active]:before:-left-2.5 [&.active]:before:w-[3px] [&.active]:before:rounded-r-[3px] [&.active]:before:bg-primary [&.active]:before:shadow-[0_0_10px_var(--accent)] [&.active]:before:content-['']",
  'in-data-[slot=sidebar]:min-h-[42px] in-data-[slot=sidebar]:[&:not(.active)]:hover:bg-surface-2 lg:in-[.side-collapsed]:justify-center lg:in-[.side-collapsed]:p-0',
].join(' ');

export function NavList({ groups, badgeFor }: { groups: Array<{ title: string; items: NavItem[] }>; badgeFor: (to: string) => { n: number; tone: string } | null }) {
  return (
    <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto p-2 in-data-[slot=sidebar]:px-2.5 in-data-[slot=sidebar]:py-2">
      {groups.map((g) => (
        <div
          className="[&+&]:mt-1.5 lg:in-[.side-collapsed]:[&+&]:mt-1.5 lg:in-[.side-collapsed]:[&+&]:border-t lg:in-[.side-collapsed]:[&+&]:border-border lg:in-[.side-collapsed]:[&+&]:pt-1.5"
          key={g.title}
        >
          <div className="px-3 pt-2.5 pb-1 text-[11px] font-bold tracking-[0.06em] text-faint uppercase lg:in-[.side-collapsed]:hidden">{g.title}</div>
          {g.items.map((i) => {
            const b = badgeFor(i.to);
            return (
              <NavLink key={i.to} to={i.to} end={i.to === '/'} className={navLink} title={i.label}>
                <span className="relative grid place-items-center">
                  <Icon name={i.icon} size={20} />
                  {b && <span className={cn(tabBadge, BADGE_TONE[b.tone], 'hidden lg:in-[.side-collapsed]:absolute lg:in-[.side-collapsed]:-top-[7px] lg:in-[.side-collapsed]:-right-3 lg:in-[.side-collapsed]:grid')}>{b.n}</span>}
                </span>
                <span className="min-w-0 flex-1 truncate lg:in-[.side-collapsed]:hidden">{i.label}</span>
                {b && <span className={cn(tabBadge, BADGE_TONE[b.tone], 'static ml-auto border-0 lg:in-[.side-collapsed]:hidden')}>{b.n}</span>}
              </NavLink>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

export const SECTION_TITLES: Record<string, string> = {
  '/': 'Пульт',
  '/salon': 'Записи',
  '/stations': 'Столы',
  '/bar': 'Бар',
  '/stock-count': 'Ревизия склада',
  '/shift': 'Смена',
  '/reports': 'Отчёты',
  '/history': 'История',
  '/tournaments': 'Турниры',
  '/bookings': 'Брони',
  '/debtors': 'Должники',
  '/expenses': 'Расходы',
  '/customers': 'Клиенты',
  '/staff': 'Сотрудники',
  '/payroll': 'Зарплата',
  '/audit': 'Аудит',
  '/settings': 'Настройки',
  '/businesses': 'Все мои бизнесы',
  '/cafe': 'Зал',
  '/kitchen': 'Кухня',
  '/waiters': 'Официанты',
  '/shop': 'Магазин',
  '/delivery': 'Доставка',
  '/hotel': 'Гостиница',
};

export function short(n: number): string {
  if (Math.abs(n) >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + ' млн';
  if (Math.abs(n) >= 10_000) return Math.round(n / 1000) + ' тыс';
  return formatNumber(n);
}
