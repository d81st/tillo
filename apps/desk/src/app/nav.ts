import { formatNumber } from '../shared/format';
import { NAV_TITLES, screens, type NavGroup, type NavItem, type ScreenNav } from '../shared/screens';

export type { NavItem };

/* Меню, вкладки и заголовки — из описаний модулей (shared/screens.ts, подключение — app/modules.ts) */

const navItems = (): ScreenNav[] => screens().flatMap((s) => s.nav ?? []);
const plain = ({ to, label, icon, perms, module, hideFor, multi }: ScreenNav): NavItem => ({ to, label, icon, perms, module, hideFor, multi });

/** Нижняя панель на телефоне: вкладки модулей по порядку; подпись, права и роли вкладки — если заданы свои */
export function navTabs(): NavItem[] {
  return navItems()
    .filter((i) => i.tab)
    .sort((a, b) => a.tab!.order - b.tab!.order)
    .map((i) => ({ ...plain(i), label: i.tab!.label ?? i.label, perms: i.tab!.perms ?? i.perms, hideFor: i.tab!.hideFor ?? i.hideFor }));
}

/** Если модулей мало, нижняя панель добирается разделами про долги и клиентов */
export function navFillers(): NavItem[] {
  return navItems()
    .filter((i) => i.filler)
    .sort((a, b) => a.filler! - b.filler!)
    .map(plain);
}

/** Все разделы по группам: боковое меню на компьютере и выдвижное меню на телефоне */
export function navGroups(): Array<{ title: string; items: NavItem[] }> {
  return (Object.keys(NAV_TITLES) as NavGroup[]).map((g) => ({
    title: NAV_TITLES[g],
    items: navItems()
      .filter((i) => i.group === g)
      .sort((a, b) => a.order - b.order)
      .map(plain),
  }));
}

/** Заголовок раздела в шапке: из страниц модулей */
export function sectionTitle(path: string): string | undefined {
  if (path === '/') return 'Пульт';
  return screens()
    .flatMap((s) => s.pages ?? [])
    .find((p) => p.path === path)?.title;
}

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

export function short(n: number): string {
  if (Math.abs(n) >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + ' млн';
  if (Math.abs(n) >= 10_000) return Math.round(n / 1000) + ' тыс';
  return formatNumber(n);
}
