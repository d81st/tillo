import { createEffect, createMemo, createSignal, ErrorBoundary, For, lazy, on, onCleanup, onMount, Show, Suspense, type JSX } from 'solid-js';
import { BRAND } from '../shared/brand';
import { brand, loginPath } from '../shared/brand.look';
import BrandMark from '../solid/shared/BrandMark.solid';
import { useAuth } from '../solid/shared/auth';
import { createNow } from '../solid/shared/hooks';
import { createBarCart } from '../core/bar/bar.cart.solid';
import DeviceButton from './DeviceButton.solid';
import BusinessSwitcher from '../core/platform/components/BusinessSwitcher.solid';
import SubscriptionBanner from '../core/billing/components/SubscriptionBanner.solid';
import { useTerms } from '../solid/shared/industry';
import { Icon } from '../solid/shared/icons.solid';
import { ScreenPart } from '../solid/shared/ScreenPart.solid';
import { closeShiftAsk, shiftAsked } from '../solid/shared/shift';
import { getTheme, setTheme, type Theme } from '../shared/theme';
import { roleLabel, initials } from '../shared/format';
import { unlockAudio } from '../shared/beep';
import { useShell } from '../solid/shell';
import { useLocation, useNavigate } from '../solid/shared/router';
import { Badge, Sheet, useConfirm, useToast } from '../solid/shared/ui';
import { Link } from '../solid/shared/Link.solid';
import { Avatar, AvatarFallback } from '../solid/components/ui/parts.solid';
import { Tooltip } from '../solid/components/ui/tooltip.solid';
import { avatarVariants } from '@/components/ui/classes';
import { app, appHeader, appMain, hdrBtn, hdrBusiness, hdrRow, hdrSection, hdrSub, hdrTitle, userCard, userName } from './shell';
import { cn } from '@/lib/utils';
import { BADGE_TONE, DESKTOP_QUERY, SIDE_KEY, menuItem, navFillers, navGroups, navTabs, sectionTitle, short, tabBadge, type NavItem } from './nav';
import { NavList, useActive } from './nav.solid';
import { ScreenError } from './ScreenError.solid';
import { screens } from '../shared/screens';

const GlobalSearch = lazy(() => import('./GlobalSearch.solid'));

/** Оболочка раздела: боковое меню (компьютер), шапка, нижние вкладки и выдвижное меню (телефон); страница — children */
export default function AppShell(props: { children: JSX.Element }) {
  const { user, canAny, hasModule } = useAuth();
  const shell = useShell();
  const summary = shell.summary;
  const barCart = createBarCart();
  const toast = useToast();
  const confirm = useConfirm();
  const location = useLocation();
  const navigate = useNavigate();
  const active = useActive();
  const now = createNow(15000);
  const [online, setOnline] = createSignal(navigator.onLine);
  onMount(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    onCleanup(() => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    });
  });
  const [drawer, setDrawer] = createSignal(false);
  const [collapsed, setCollapsed] = createSignal(
    (() => {
      try {
        return localStorage.getItem(SIDE_KEY) === '1';
      } catch {
        return false;
      }
    })(),
  );
  const toggleMenu = () => {
    if (!window.matchMedia(DESKTOP_QUERY).matches) return setDrawer(true);
    const next = !collapsed();
    try {
      localStorage.setItem(SIDE_KEY, next ? '1' : '0');
    } catch {
      /* без хранилища — просто не запоминаем */
    }
    setCollapsed(next);
  };
  const [userMenu, setUserMenu] = createSignal(false);
  const [bizMenu, setBizMenu] = createSignal(false);
  const [theme, setThemeState] = createSignal<Theme>(getTheme());
  const [searching, setSearching] = createSignal(false);
  // Ctrl+K (⌘K на Mac) — быстрый поиск из любого раздела
  onMount(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K' || e.key === 'л' || e.key === 'Л')) {
        e.preventDefault();
        setSearching(true);
      }
    };
    window.addEventListener('keydown', onKey);
    onCleanup(() => window.removeEventListener('keydown', onKey));
  });

  // Слова отрасли: в магазине раздел «Бар» называется «Касса»
  const terms = useTerms();
  const relabel = (i: NavItem): NavItem => (i.to === '/bar' ? { ...i, label: terms().bar, icon: user()?.industry === 'shop' ? 'store' : i.icon } : i);
  const businesses = () => user()?.businesses ?? [];
  const multi = () => businesses().length > 1 && businesses().some((b) => b.canReports);
  const allowed = (i: NavItem) => {
    const u = user();
    return (!i.perms || canAny(...i.perms)) && (!i.module || hasModule(i.module)) && !(u && i.hideFor?.includes(u.role)) && (!i.multi || multi());
  };
  // На телефоне в нижней панели не больше пяти вкладок: иначе подписи обрезаются. Остальное — в меню «☰»
  const tabs = createMemo(() => {
    const allTabs = navTabs().filter(allowed).map(relabel);
    const reportsTab = allTabs.find((t) => t.to === '/reports');
    const baseTabs = allTabs.length > 5 ? [...allTabs.filter((t) => t !== reportsTab).slice(0, reportsTab ? 4 : 5), ...(reportsTab ? [reportsTab] : [])] : allTabs;
    const out = [...baseTabs];
    for (const f of navFillers().filter(allowed)) if (out.length < 5) out.splice(out.length - (out.at(-1)?.to === '/reports' ? 1 : 0), 0, f);
    return out;
  });
  const groups = createMemo(() =>
    navGroups()
      .map((g) => ({ ...g, items: g.items.filter(allowed).map(relabel) }))
      .filter((g) => g.items.length > 0),
  );
  // Мастеру салона касса и выручка смены не показываются — только его записи и заработок
  const showShift = () => hasModule('shifts') && !['master', 'waiter', 'cook'].includes(user()?.role ?? '');
  const title = () => (location().pathname === '/bar' ? terms().bar : (sectionTitle(location().pathname) ?? BRAND.name));
  // Модули включённые и доступные этому сотруднику: их значки, строки сводки и сигналы
  const liveScreens = () => screens().filter((s) => s.module === 'core' || hasModule(s.module as never));
  const statusLines = () => {
    const s = summary();
    return s ? liveScreens().flatMap((m) => (m.status ? [m.status(s)] : [])).filter((x) => x !== null) : [];
  };

  // Сигналы модулей по сводке («время вышло» на столе клуба — подстраховка к отсчёту на карточках)
  createEffect(
    on(summary, (s) => {
      if (s) for (const m of liveScreens()) m.onSummary?.(s, toast.error);
    }),
  );

  // Заголовок вкладки браузера: «⏰ PS 3», пока модулю нужно внимание, иначе — раздел и бизнес
  createEffect(() => {
    const s = summary();
    const alert = s ? liveScreens().map((m) => m.tabTitle?.(s)).find((x): x is string => !!x) : null;
    document.title = alert ? `${alert} — ${BRAND.name}` : `${title()} — ${s?.business.name ?? BRAND.name}`;
  });

  onMount(() => window.addEventListener('pointerdown', () => unlockAudio(), { once: true }));

  createEffect(
    on(
      () => location().pathname,
      () => {
        setDrawer(false);
        window.scrollTo(0, 0);
      },
      { defer: true },
    ),
  );

  // Pull-to-refresh: жест вниз от верха страницы
  let pull: { y: number; active: boolean } | null = null;
  let pullNow = 0;
  const [pullDy, setPullDy] = createSignal(0);
  const [pulling, setPulling] = createSignal(false);
  onMount(() => {
    const onStart = (e: TouchEvent) => {
      // Открыто окно (data-slot="sheet-overlay") — жест принадлежит ему
      if (window.scrollY > 0 || document.body.hasAttribute('data-scroll-locked') || document.querySelector('[data-slot=sheet-overlay]')) return;
      pull = { y: e.touches[0].clientY, active: true };
    };
    const onMove = (e: TouchEvent) => {
      if (!pull?.active) return;
      const dy = e.touches[0].clientY - pull.y;
      pullNow = dy > 0 ? Math.min(dy, 110) : 0;
      setPullDy(pullNow);
    };
    const onEnd = () => {
      if (!pull?.active) return;
      pull = null;
      const dy = pullNow;
      pullNow = 0;
      setPullDy(0);
      if (dy > 75) {
        setPulling(true);
        void runPageRefresh().finally(() => setPulling(false));
      }
    };
    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: true });
    window.addEventListener('touchend', onEnd);
    onCleanup(() => {
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
    });
  });

  const shift = () => summary()?.shift ?? null;
  const badgeFor = (to: string): { n: number; tone: string } | null => {
    // В корзине бара что-то лежит — видно с любой страницы
    if (to === '/bar' && barCart.count() > 0) return { n: barCart.count(), tone: 'accent' };
    const s = summary();
    if (!s) return null;
    for (const m of liveScreens()) {
      const b = m.badges?.[to]?.(s);
      if (b) return b;
    }
    if (to === '/bar' && s.lowStock > 0) return { n: s.lowStock, tone: 'warning' };
    if (to === '/debtors' && s.debts.unapprovedCount > 0 && canAny('debts.approve')) return { n: s.debts.unapprovedCount, tone: 'warning' };
    if (to === '/debtors' && s.debts.dueCount > 0) return { n: s.debts.dueCount, tone: 'danger' };
    if (to === '/debtors' && s.debts.customers > 0) return { n: s.debts.customers, tone: 'warning' };
    return null;
  };

  const clock = () => new Date(now()).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const who = () => user()?.fullName || user()?.username || '?';
  const role = () => {
    const u = user();
    return u ? roleLabel(u.role, u.industry) : '';
  };
  const progress = () => statusLines().find((l) => l.progress !== undefined);

  return (
    // side-collapsed — метка свёрнутого бокового меню: по ней прячутся подписи (lg:in-[.side-collapsed]:…)
    <div class={cn(app, collapsed() && 'side-collapsed lg:[--side-w:76px]')}>
      <aside
        data-slot="sidebar"
        class="z-40 hidden w-[var(--side-w)] overflow-hidden border-r border-border bg-card [transition:width_0.18s_ease] print:hidden! lg:fixed lg:inset-y-0 lg:left-0 lg:flex lg:flex-col"
        aria-label="Разделы"
      >
        {/* Название бизнеса — кнопка переключателя: один вход, несколько бизнесов */}
        <button
          type="button"
          class="flex h-16 shrink-0 items-center gap-2.5 border-b border-border px-[18px] text-left hover:bg-surface-2 lg:in-[.side-collapsed]:justify-center lg:in-[.side-collapsed]:px-0"
          onClick={() => setBizMenu(true)}
          title="Мои бизнесы"
        >
          <BrandMark name={summary()?.business.name ?? BRAND.name} logo={brand()?.logo} />
          <span class="min-w-0 flex-1 truncate font-heading font-bold tracking-[0.005em] lg:in-[.side-collapsed]:hidden">{summary()?.business.name ?? BRAND.name}</span>
          <Icon name="chevronDown" size={16} class="shrink-0 text-muted-foreground lg:in-[.side-collapsed]:hidden" />
        </button>
        <NavList groups={groups()} badgeFor={badgeFor} />
        {/* Коротко о бизнесе — одной строкой: зал и выручка. Смена уже видна в шапке («Смена открыта»).
            На невысоком экране строка прячется, чтобы пункты меню («Аудит», «Настройки») были видны без прокрутки */}
        <Show when={summary() && (statusLines().length > 0 || (canAny('reports.view') && summary()!.today))}>
          <div
            class="mx-3 mb-2.5 flex flex-none flex-col gap-1.5 rounded-[var(--radius-sm)] border border-border bg-surface-2 px-3 py-2 in-[.side-collapsed]:hidden [@media(max-height:960px)]:hidden"
            aria-label="Коротко о бизнесе"
          >
            <div class="flex items-baseline justify-between gap-2 text-[12.5px] text-muted-foreground">
              <For each={statusLines()}>
                {(l) => (
                  <span class="truncate">
                    {l.label} <b class="text-[13px] text-foreground tabular-nums">{l.value}</b>
                  </span>
                )}
              </For>
              <Show when={canAny('reports.view') && summary()!.today}>
                <b class="ml-auto text-[13px] text-money-in tabular-nums" title="Выручка сегодня">
                  {short(summary()!.today!.revenue)}
                </b>
              </Show>
            </div>
            <Show when={progress()}>
              {(p) => (
                <span class="block h-1 overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
                  <i
                    class="block h-full rounded-[inherit] bg-[linear-gradient(90deg,var(--accent),var(--card))] transition-[width] duration-600 ease-[var(--ease,ease)]"
                    style={{ width: `${(p().progress ?? 0) * 100}%` }}
                  />
                </span>
              )}
            </Show>
          </div>
        </Show>
        <button
          type="button"
          class="flex shrink-0 items-center gap-2.5 border-t border-border px-4 py-3 text-left hover:bg-surface-2 lg:in-[.side-collapsed]:justify-center lg:in-[.side-collapsed]:px-0"
          onClick={() => setUserMenu(true)}
          title="Аккаунт"
        >
          <Avatar tone="solid" size="sm">
            <AvatarFallback>{initials(who())}</AvatarFallback>
          </Avatar>
          <span class="flex min-w-0 flex-col lg:in-[.side-collapsed]:hidden">
            <span class="truncate font-semibold">{user()?.fullName || user()?.username}</span>
            <span class="text-[12px] text-muted-foreground">{role()}</span>
          </span>
        </button>
      </aside>

      <div class="print:ml-0! lg:ml-[var(--side-w)] lg:min-w-0 lg:[transition:margin-left_0.18s_ease]">
        <header class={appHeader}>
          <div class={hdrRow}>
            {/* Значок меню прижат к той же линии, что и содержимое страницы (кнопка шире значка) */}
            <Tooltip
              placement="bottom"
              label={collapsed() ? 'Показать меню' : 'Меню'}
              trigger={(tip) => (
                <button type="button" {...tip} class={cn(hdrBtn, '-ml-2.5')} onClick={toggleMenu} aria-label={collapsed() ? 'Показать меню' : 'Меню'}>
                  <Icon name="menu" size={24} />
                </button>
              )}
            />
            <div class={hdrTitle}>
              <div class={hdrSection}>{title()}</div>
              <div class={cn(hdrSub, !showShift() && 'lg:hidden')}>
                {/* На компьютере имя бизнеса уже в боковом меню. На телефоне меню закрыто — имя остаётся в шапке. */}
                <button
                  type="button"
                  class={cn(hdrBusiness, 'inline-flex max-w-full items-center gap-0.5 py-3 -my-3 text-left lg:hidden')}
                  // Меню бизнесов — у владельца и администратора; у сотрудника один бизнес
                  onClick={() => (user()?.role === 'owner' || user()?.role === 'admin' ? setBizMenu(true) : undefined)}
                  aria-label="Мои бизнесы"
                >
                  <span class="truncate">{summary()?.business.name ?? BRAND.name}</span>
                  <Show when={businesses().length > 1}>
                    <Icon name="chevronDown" size={16} class="shrink-0" />
                  </Show>
                </button>
                <Show when={showShift()}>
                  <span class={cn('inline-flex cursor-pointer items-center gap-[5px] whitespace-nowrap', shift() ? 'text-money-in' : 'text-money-debt')} onClick={() => navigate('/shift')} role="link">
                    <span class={cn('size-[7px] rounded-full', shift() ? 'bg-money-in shadow-[0_0_0_3px_var(--in-soft)]' : 'bg-money-debt')} />
                    {/* На узком телефоне — без слова «Смена», чтобы название бизнеса не обрезалось */}
                    <Show when={summary()} fallback="…">
                      <span class="max-[420px]:hidden">Смена </span>
                      {shift() ? 'открыта' : 'закрыта'}
                    </Show>
                  </span>
                </Show>
              </div>
            </div>
            <DeviceButton />
            <button
              type="button"
              class={cn(
                hdrBtn,
                'inline-flex w-auto items-center gap-2 px-2.5 text-muted-foreground hover:bg-surface-2 hover:text-foreground lg:h-[38px] lg:min-w-[220px] lg:justify-start lg:border lg:border-border lg:bg-card',
              )}
              onClick={() => setSearching(true)}
              aria-label="Поиск (Ctrl+K)"
              title="Поиск (Ctrl+K)"
            >
              <Icon name="search" size={20} />
              <span class="hidden items-center gap-2 text-[13px] font-semibold lg:inline-flex lg:flex-1 lg:justify-between [&_kbd]:rounded-[6px] [&_kbd]:border [&_kbd]:border-border-strong [&_kbd]:bg-surface-2 [&_kbd]:px-1.5 [&_kbd]:py-px [&_kbd]:font-mono [&_kbd]:text-[11px] [&_kbd]:text-muted-foreground">
                Поиск<kbd>Ctrl K</kbd>
              </span>
            </button>
            <div class="font-mono text-[14px] tracking-[-0.01em] text-muted-foreground tabular-nums max-[381px]:hidden lg:order-4 lg:hidden">{clock()}</div>
            <button type="button" data-slot="avatar" class={cn(avatarVariants({ tone: 'solid', size: 'sm' }), 'lg:hidden')} onClick={() => setUserMenu(true)} aria-label="Пользователь">
              {initials(who())}
            </button>
          </div>
          <Show when={!online()}>
            <div class="flex items-center justify-center gap-2 bg-[var(--debt-soft)] px-3 py-1.5 text-[13px] text-money-debt lg:order-5 lg:-mx-7 lg:basis-full">
              <Icon name="wifiOff" size={16} /> Нет связи — данные могут быть устаревшими
            </div>
          </Show>
        </header>

        <div
          class="grid place-items-center overflow-hidden text-muted-foreground [transition:height_0.15s] print:hidden!"
          style={{ height: `${pulling() ? 44 : pullDy() * 0.5}px` }}
          aria-hidden={!pulling() && !pullDy()}
        >
          <Show when={pulling() || pullDy() > 20}>
            <Icon name="refresh" size={20} class={pulling() || pullDy() > 75 ? 'animate-refresh' : ''} />
          </Show>
        </div>

        <Show when={searching()}>
          <Suspense>
            <GlobalSearch pages={groups().flatMap((g) => g.items)} onClose={() => setSearching(false)} />
          </Suspense>
        </Show>
        <main class={appMain}>
          {/* Каждый раздел — заново: своя анимация появления и свой обработчик ошибок.
              Только прозрачность: сдвиг (transform) сломал бы окна и панели с position: fixed внутри раздела */}
          <Show when={location().pathname} keyed>
            <div class="animate-page motion-reduce:animate-none">
              <SubscriptionBanner />
              <ErrorBoundary fallback={(err, reset) => <ScreenError error={err} reset={reset} />}>{props.children}</ErrorBoundary>
            </div>
          </Show>
        </main>
      </div>

      {/* Открыта клавиатура (узко и низко) — меню не занимает остаток экрана */}
      <nav
        class="[@media(max-height:420px)_and_(max-width:480px)]:hidden fixed inset-x-0 bottom-0 z-30 flex justify-center border-t border-border bg-[rgba(17,23,34,0.96)] pb-[var(--safe-b)] backdrop-blur-[12px] print:hidden! in-data-[theme=light]:bg-[rgba(255,255,255,0.96)] lg:hidden"
        aria-label="Основные разделы"
      >
        <For each={tabs()}>
          {(t) => {
            const b = () => badgeFor(t.to);
            return (
              <Link
                to={t.to}
                aria-current={active(t.to) ? 'page' : undefined}
                class={cn(
                  "relative flex h-[var(--tabbar-h)] max-w-[140px] min-w-0 flex-1 flex-col items-center justify-center gap-[3px] px-0.5 text-[11px] font-semibold text-muted-foreground no-underline [transition:color_0.2s] [&.active]:text-primary [&.active]:before:absolute [&.active]:before:top-0 [&.active]:before:left-1/2 [&.active]:before:-ml-3.5 [&.active]:before:h-[3px] [&.active]:before:w-7 [&.active]:before:rounded-b-[3px] [&.active]:before:bg-primary [&.active]:before:shadow-[0_0_10px_var(--accent)] [&.active]:before:content-['']",
                  active(t.to) && 'active',
                )}
              >
                <span class="relative">
                  <Icon name={t.icon} size={24} />
                  <Show when={b()}>{(x) => <span class={cn(tabBadge, BADGE_TONE[x().tone])}>{x().n}</span>}</Show>
                </span>
                <span class="max-w-full truncate">{t.label}</span>
              </Link>
            );
          }}
        </For>
      </nav>

      <Show when={shiftAsked() && screens().find((x) => x.shift?.open)}>{(m) => <ScreenPart load={m().shift!.open!} props={{ onClose: closeShiftAsk }} />}</Show>
      <Show when={drawer()}>
        <div class="fixed inset-0 z-60 animate-fade bg-[rgba(0,0,0,0.55)] in-data-[theme=light]:bg-[rgba(15,22,35,0.4)]" onClick={() => setDrawer(false)}>
          <aside
            class="absolute inset-y-0 left-0 flex w-[min(320px,86vw)] animate-drawer flex-col border-r border-border bg-card pt-[env(safe-area-inset-top,0px)]"
            onClick={(e) => e.stopPropagation()}
            aria-label="Меню"
          >
            <div class="flex items-start justify-between border-b border-border pt-4 pr-3 pb-3 pl-[18px]">
              <div class="min-w-0">
                <button
                  type="button"
                  class="flex max-w-full items-center gap-2 text-left font-heading text-[18px] font-bold tracking-[0.005em]"
                  onClick={() => {
                    setDrawer(false);
                    setBizMenu(true);
                  }}
                >
                  <Show when={brand()?.logo}>{(logo) => <BrandMark name="" logo={logo()} size={30} />}</Show>
                  <span class="truncate">{summary()?.business.name ?? BRAND.name}</span>
                  <Icon name="chevronDown" size={16} class="shrink-0 text-muted-foreground" />
                </button>
                <div class="mt-0.5 text-[13px] text-muted-foreground">
                  {user()?.fullName || user()?.username} · {role()}
                </div>
              </div>
              <button type="button" class={hdrBtn} onClick={() => setDrawer(false)} aria-label="Закрыть меню">
                <Icon name="close" size={24} />
              </button>
            </div>
            <NavList groups={groups()} badgeFor={badgeFor} />
            <div class="border-t border-border px-[18px] pt-3 pb-[calc(12px+var(--safe-b))] text-[12px] text-faint">v2.0</div>
          </aside>
        </div>
      </Show>

      <Show when={bizMenu()}>
        <BusinessSwitcher onClose={() => setBizMenu(false)} />
      </Show>

      <Show when={userMenu() && user()}>
        {(u) => (
          <Sheet title="Аккаунт" onClose={() => setUserMenu(false)}>
            <div class={userCard}>
              <Avatar tone="solid" size="lg">
                <AvatarFallback>{initials(u().fullName || u().username)}</AvatarFallback>
              </Avatar>
              <div>
                <div class={userName}>{u().fullName || u().username}</div>
                <div class="text-muted-foreground">
                  {u().username} · {roleLabel(u().role, u().industry)}
                </div>
              </div>
            </div>
            <div class="flex flex-col gap-1">
              <button
                type="button"
                class={menuItem}
                onClick={() => {
                  setUserMenu(false);
                  setBizMenu(true);
                }}
              >
                <Icon name="store" size={20} />
                <span class="flex-1">Мои бизнесы</span>
                <Show when={businesses().length > 1}>
                  <Badge>{businesses().length}</Badge>
                </Show>
              </button>
              <button
                type="button"
                class={menuItem}
                onClick={() => {
                  const t = theme() === 'dark' ? 'light' : 'dark';
                  setTheme(t);
                  setThemeState(t);
                }}
              >
                <Icon name={theme() === 'dark' ? 'sun' : 'moon'} size={20} />
                <span>{theme() === 'dark' ? 'Светлая тема' : 'Тёмная тема'}</span>
              </button>
              <button
                type="button"
                class={menuItem}
                onClick={() => {
                  setUserMenu(false);
                  navigate('/settings?tab=account');
                }}
              >
                <Icon name="lock" size={20} />
                <span>Сменить пароль</span>
              </button>
              <button
                type="button"
                class={cn(menuItem, 'text-money-out')}
                onClick={async () => {
                  setUserMenu(false);
                  const r = await confirm({ title: 'Выйти из аккаунта?', confirmText: 'Выйти', danger: true });
                  if (r.ok) {
                    await shell.logout();
                    navigate(loginPath(), { replace: true });
                  }
                }}
              >
                <Icon name="logout" size={20} />
                <span>Выйти</span>
              </button>
            </div>
          </Sheet>
        )}
      </Show>
    </div>
  );
}

/** Обновить открытый раздел (жест «потянуть вниз») — функция, которую раздел сообщил оболочке */
let pageRefresh: (() => Promise<unknown>) | null = null;
export function registerPageRefresh(fn: (() => Promise<unknown>) | null): void {
  pageRefresh = fn;
}
async function runPageRefresh(): Promise<void> {
  await pageRefresh?.();
}
