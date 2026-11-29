import { NavLink } from 'react-router-dom';
import { Icon } from '../shared/icons';
import { formatNumber } from '../shared/format';
import { NAV_TITLES, screens, type NavGroup, type NavItem, type ScreenNav } from '../shared/screens';
import { cn } from '@/lib/utils';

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

export function short(n: number): string {
  if (Math.abs(n) >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + ' млн';
  if (Math.abs(n) >= 10_000) return Math.round(n / 1000) + ' тыс';
  return formatNumber(n);
}
