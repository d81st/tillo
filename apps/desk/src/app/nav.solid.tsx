import { For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { Icon } from '../solid/shared/icons.solid';
import { Link } from '../solid/shared/Link.solid';
import { useLocation } from '../solid/shared/router';
import { BADGE_TONE, navLink, tabBadge, type NavItem } from './nav';

export type BadgeFor = (to: string) => { n: number; tone: string } | null;

/** Пункт меню открыт: «/» — только сам пульт, остальные — раздел и его подстраницы (как NavLink у react-router) */
export function useActive(): (to: string) => boolean {
  const location = useLocation();
  return (to) => {
    const path = location().pathname;
    return to === '/' ? path === '/' : path === to || path.startsWith(`${to}/`);
  };
}

/** Боковое и выдвижное меню: разделы по группам, значки «сколько ждёт внимания» */
export function NavList(props: { groups: Array<{ title: string; items: NavItem[] }>; badgeFor: BadgeFor }) {
  const active = useActive();
  return (
    <nav class="flex flex-1 flex-col gap-0.5 overflow-y-auto p-2 in-data-[slot=sidebar]:px-2.5 in-data-[slot=sidebar]:py-2">
      <For each={props.groups}>
        {(g) => (
          <div class="[&+&]:mt-1.5 lg:in-[.side-collapsed]:[&+&]:mt-1.5 lg:in-[.side-collapsed]:[&+&]:border-t lg:in-[.side-collapsed]:[&+&]:border-border lg:in-[.side-collapsed]:[&+&]:pt-1.5">
            <div class="px-3 pt-2.5 pb-1 text-[11px] font-bold tracking-[0.06em] text-faint uppercase lg:in-[.side-collapsed]:hidden">{g.title}</div>
            <For each={g.items}>
              {(i) => {
                const b = () => props.badgeFor(i.to);
                return (
                  <Link to={i.to} class={cn(navLink, active(i.to) && 'active')} aria-current={active(i.to) ? 'page' : undefined} title={i.label}>
                    <span class="relative grid place-items-center">
                      <Icon name={i.icon} size={20} />
                      <Show when={b()}>
                        {(x) => (
                          <span class={cn(tabBadge, BADGE_TONE[x().tone], 'hidden lg:in-[.side-collapsed]:absolute lg:in-[.side-collapsed]:-top-[7px] lg:in-[.side-collapsed]:-right-3 lg:in-[.side-collapsed]:grid')}>
                            {x().n}
                          </span>
                        )}
                      </Show>
                    </span>
                    <span class="min-w-0 flex-1 truncate lg:in-[.side-collapsed]:hidden">{i.label}</span>
                    <Show when={b()}>{(x) => <span class={cn(tabBadge, BADGE_TONE[x().tone], 'static ml-auto border-0 lg:in-[.side-collapsed]:hidden')}>{x().n}</span>}</Show>
                  </Link>
                );
              }}
            </For>
          </div>
        )}
      </For>
    </nav>
  );
}
