import { useEffect, useRef, useState } from 'react';
import { BRAND } from '../shared/brand';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../shared/auth';
import { useNow, useOnline } from '../shared/hooks';
import { useBarCart } from '../shared/barCart';
import ErrorBoundary from './ErrorBoundary';
import GlobalSearch from './GlobalSearch';
import BusinessSwitcher from './BusinessSwitcher';
import { useIndustry, useTerms } from '../shared/industry';
import { Icon, type IconName } from '../shared/icons';
import { getTheme, setTheme, type Theme } from '../shared/theme';
import { formatNumber, formatTime, ROLE_LABELS, initials } from '../shared/format';
import { signalTimeUp, unlockAudio, usePageRefreshRunner, useSummary } from '../shared/summary';
import { Badge, Sheet, useConfirm, useToast } from '../shared/ui';
import { app, appHeader, appMain, hdrBtn, hdrClub, hdrRow, hdrSection, hdrSub, hdrTitle, userCard, userName } from './shell';
import type { ModuleKey, Permission, Role } from '../shared/types';
import { cn } from '@/lib/utils';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

interface NavItem {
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

const TABS: NavItem[] = [
  { to: '/', label: 'Пульт', icon: 'home', hideFor: ['master', 'waiter', 'cook'] },
  { to: '/cafe', label: 'Зал', icon: 'grid', module: 'cafe', perms: ['orders.manage', 'orders.pay', 'reports.view'] },
  { to: '/kitchen', label: 'Кухня', icon: 'timer', module: 'cafe', perms: ['kitchen.view', 'orders.manage'], hideFor: ['owner', 'admin', 'operator'] },
  { to: '/salon', label: 'Записи', icon: 'scissors', module: 'salon' },
  { to: '/stations', label: 'Столы', icon: 'grid', module: 'stations' },
  { to: '/bar', label: 'Бар', icon: 'cup', module: 'bar', hideFor: ['master', 'waiter', 'cook'] },
  { to: '/shift', label: 'Смена', icon: 'shift', module: 'shifts', hideFor: ['master', 'waiter', 'cook'] },
  { to: '/reports', label: 'Отчёты', icon: 'chart', perms: ['reports.view'] },
];

/** Если модулей мало, нижняя панель добирается разделами про долги и клиентов */
const TAB_FILLERS: NavItem[] = [
  { to: '/debtors', label: 'Должники', icon: 'debt', perms: ['debts.manage', 'reports.view'], module: 'debts' },
  { to: '/customers', label: 'Клиенты', icon: 'book', hideFor: ['master', 'waiter', 'cook'] },
];

/** Все разделы по группам: боковое меню на компьютере и выдвижное меню на телефоне */
const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: 'Работа',
    items: [
      { to: '/', label: 'Пульт', icon: 'home', hideFor: ['master', 'waiter', 'cook'] },
      { to: '/cafe', label: 'Зал', icon: 'grid', module: 'cafe', perms: ['orders.manage', 'orders.pay', 'reports.view'] },
      { to: '/kitchen', label: 'Кухня', icon: 'timer', module: 'cafe', perms: ['kitchen.view', 'orders.manage', 'reports.view'] },
      { to: '/salon', label: 'Записи', icon: 'scissors', module: 'salon' },
      { to: '/stations', label: 'Столы', icon: 'grid', module: 'stations' },
      { to: '/bookings', label: 'Брони', icon: 'calendar', module: 'bookings' },
      { to: '/bar', label: 'Бар', icon: 'cup', module: 'bar', hideFor: ['master', 'waiter', 'cook'] },
      { to: '/shift', label: 'Смена', icon: 'shift', module: 'shifts', hideFor: ['master', 'waiter', 'cook'] },
      { to: '/history', label: 'История', icon: 'history', module: 'stations' },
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
      { to: '/audit', label: 'Аудит', icon: 'shield', perms: ['audit.view'] },
      { to: '/settings', label: 'Настройки', icon: 'settings' },
    ],
  },
];

/** Широкий экран: вместо нижних вкладок — боковое меню, его сворачивает кнопка «☰» */
/** Подписи в шапке: показатели клуба пилюлями */
const kpiChip =
  'inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-[13px] whitespace-nowrap text-muted-foreground [&_b]:text-foreground [&_b]:tabular-nums';
const menuItem = 'flex min-h-[52px] items-center gap-3 rounded-md px-3 text-left font-medium active:bg-surface-2 disabled:opacity-45';

const DESKTOP_QUERY = '(min-width: 1024px)';
const SIDE_KEY = 'tillo_sidebar_collapsed';

/** Число на значке раздела: сколько ждёт внимания */
const tabBadge =
  'absolute -top-1.5 -right-3 grid h-[18px] min-w-[18px] place-items-center rounded-full border-2 border-card px-[5px] text-[11px] font-bold text-white';
const BADGE_TONE: Record<string, string> = {
  danger: 'bg-money-out',
  warning: 'bg-money-debt text-[#1b1300] in-data-[theme=light]:text-white',
  accent: 'bg-primary',
};
/** Пункт меню: активный — подсвечен и отмечен светящейся полоской слева */
const navLink = [
  'relative flex min-h-12 items-center gap-3 rounded-md px-3 font-medium text-foreground no-underline [transition:background_0.15s,color_0.15s]',
  "[&.active]:bg-[var(--accent-soft)] [&.active]:text-primary [&.active]:before:absolute [&.active]:before:top-2.5 [&.active]:before:bottom-2.5 [&.active]:before:-left-2.5 [&.active]:before:w-[3px] [&.active]:before:rounded-r-[3px] [&.active]:before:bg-primary [&.active]:before:shadow-[0_0_10px_var(--accent)] [&.active]:before:content-['']",
  'in-data-[slot=sidebar]:min-h-[42px] in-data-[slot=sidebar]:[&:not(.active)]:hover:bg-surface-2 lg:in-[.side-collapsed]:justify-center lg:in-[.side-collapsed]:p-0',
].join(' ');

function NavList({ groups, badgeFor }: { groups: Array<{ title: string; items: NavItem[] }>; badgeFor: (to: string) => { n: number; tone: string } | null }) {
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
  '/shift': 'Смена',
  '/reports': 'Отчёты',
  '/history': 'История',
  '/bookings': 'Брони',
  '/debtors': 'Должники',
  '/expenses': 'Расходы',
  '/customers': 'Клиенты',
  '/staff': 'Сотрудники',
  '/audit': 'Аудит',
  '/settings': 'Настройки',
  '/businesses': 'Все мои бизнесы',
  '/cafe': 'Зал',
  '/kitchen': 'Кухня',
};

function short(n: number): string {
  if (Math.abs(n) >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + ' млн';
  if (Math.abs(n) >= 10_000) return Math.round(n / 1000) + ' тыс';
  return formatNumber(n);
}

export default function AppShell() {
  const { user, canAny, logout, hasModule } = useAuth();
  const { summary } = useSummary();
  const barCart = useBarCart();
  const toast = useToast();
  const confirm = useConfirm();
  const location = useLocation();
  const navigate = useNavigate();
  const online = useOnline();
  const now = useNow(15000);
  const [drawer, setDrawer] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const toggleMenu = () => {
    if (!window.matchMedia(DESKTOP_QUERY).matches) return setDrawer(true);
    setCollapsed((c) => {
      try {
        localStorage.setItem(SIDE_KEY, c ? '0' : '1');
      } catch {
        /* без хранилища — просто не запоминаем */
      }
      return !c;
    });
  };
  const [userMenu, setUserMenu] = useState(false);
  const [bizMenu, setBizMenu] = useState(false);
  const [theme, setThemeState] = useState<Theme>(getTheme);
  const [searching, setSearching] = useState(false);
  // Ctrl+K (⌘K на Mac) — быстрый поиск из любого раздела
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K' || e.key === 'л' || e.key === 'Л')) {
        e.preventDefault();
        setSearching(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const runRefresh = usePageRefreshRunner();

  // Слова отрасли: в магазине раздел «Бар» называется «Касса»
  const terms = useTerms();
  const industry = useIndustry();
  const relabel = (i: NavItem): NavItem => (i.to === '/bar' ? { ...i, label: terms.bar, icon: industry === 'shop' ? 'store' : i.icon } : i);
  const businesses = user?.businesses ?? [];
  const multi = businesses.length > 1 && businesses.some((b) => b.canReports);
  const allowed = (i: NavItem) =>
    (!i.perms || canAny(...i.perms)) &&
    (!i.module || hasModule(i.module)) &&
    !(user && i.hideFor?.includes(user.role)) &&
    (!i.multi || multi);
  const baseTabs = TABS.filter(allowed).map(relabel);
  const tabs = [...baseTabs];
  for (const f of TAB_FILLERS.filter(allowed)) if (tabs.length < 5) tabs.splice(tabs.length - (tabs.at(-1)?.to === '/reports' ? 1 : 0), 0, f);
  const groups = NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter(allowed).map(relabel) })).filter((g) => g.items.length > 0);
  // Мастеру салона касса и выручка смены не показываются — только его записи и заработок
  const showShift = hasModule('shifts') && !['master', 'waiter', 'cook'].includes(user?.role ?? '');
  const showStations = hasModule('stations');
  const title = location.pathname === '/bar' ? terms.bar : SECTION_TITLES[location.pathname] ?? BRAND.name;

  // Сигнал «время вышло» из сводки (подстраховка к локальному отсчёту на карточках)
  useEffect(() => {
    summary?.timeUpSessions.forEach((t) => signalTimeUp(t.sessionId, t.stationName, toast.error));
  }, [summary, toast]);

  // Заголовок вкладки браузера: «⏰ PS 3» пока есть столы с истёкшим временем
  useEffect(() => {
    const up = summary?.timeUpSessions ?? [];
    document.title = up.length ? `⏰ ${up.map((u) => u.stationName).join(', ')} — ${BRAND.name}` : `${title} — ${summary?.club.name ?? BRAND.name}`;
  }, [summary, title]);

  useEffect(() => {
    const unlock = () => unlockAudio();
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => window.removeEventListener('pointerdown', unlock);
  }, []);

  useEffect(() => {
    setDrawer(false);
    window.scrollTo(0, 0);
  }, [location.pathname]);

  // Pull-to-refresh: жест вниз от верха страницы
  const pull = useRef<{ y: number; active: boolean } | null>(null);
  const pullRef = useRef(0);
  const [pullDy, setPullDy] = useState(0);
  const [pulling, setPulling] = useState(false);
  useEffect(() => {
    const onStart = (e: TouchEvent) => {
      if (window.scrollY > 0 || document.body.hasAttribute('data-scroll-locked')) return;
      pull.current = { y: e.touches[0].clientY, active: true };
    };
    const onMove = (e: TouchEvent) => {
      if (!pull.current?.active) return;
      const dy = e.touches[0].clientY - pull.current.y;
      pullRef.current = dy > 0 ? Math.min(dy, 110) : 0;
      setPullDy(pullRef.current);
    };
    const onEnd = async () => {
      if (!pull.current?.active) return;
      pull.current = null;
      const dy = pullRef.current;
      pullRef.current = 0;
      setPullDy(0);
      if (dy > 75) {
        setPulling(true);
        runRefresh().finally(() => setPulling(false));
      }
    };
    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: true });
    window.addEventListener('touchend', onEnd);
    return () => {
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
    };
  }, [runRefresh]);

  const shift = summary?.shift ?? null;
  const badgeFor = (to: string): { n: number; tone: string } | null => {
    // В корзине бара что-то лежит — видно с любой страницы
    if (to === '/bar' && barCart.count > 0) return { n: barCart.count, tone: 'accent' };
    if (!summary) return null;
    if (to === '/stations' && summary.stations.busy > 0)
      return summary.stations.timeUp > 0 ? { n: summary.stations.timeUp, tone: 'danger' } : { n: summary.stations.busy, tone: 'accent' };
    if (to === '/bar' && summary.lowStock > 0) return { n: summary.lowStock, tone: 'warning' };
    if (to === '/reports' && summary.debts.customers > 0) return { n: summary.debts.customers, tone: 'warning' };
    if (to === '/debtors' && summary.debts.unapprovedCount > 0 && canAny('debts.approve')) return { n: summary.debts.unapprovedCount, tone: 'warning' };
    if (to === '/debtors' && summary.debts.dueCount > 0) return { n: summary.debts.dueCount, tone: 'danger' };
    if (to === '/debtors' && summary.debts.customers > 0) return { n: summary.debts.customers, tone: 'warning' };
    return null;
  };

  const clock = new Date(now).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

  return (
    // side-collapsed — метка свёрнутого бокового меню: по ней прячутся подписи (lg:in-[.side-collapsed]:…)
    <div className={cn(app, collapsed && 'side-collapsed lg:[--side-w:76px]')}>
      <aside
        data-slot="sidebar"
        className="z-40 hidden w-[var(--side-w)] overflow-hidden border-r border-border bg-card [transition:width_0.18s_ease] print:hidden! lg:fixed lg:inset-y-0 lg:left-0 lg:flex lg:flex-col"
        aria-label="Разделы"
      >
        {/* Название бизнеса — кнопка переключателя: один вход, несколько бизнесов */}
        <button
          type="button"
          className="flex h-16 shrink-0 items-center gap-2.5 border-b border-border px-[18px] text-left hover:bg-surface-2 lg:in-[.side-collapsed]:justify-center lg:in-[.side-collapsed]:px-0"
          onClick={() => setBizMenu(true)}
          title="Мои бизнесы"
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-primary font-heading text-[14px] font-extrabold text-white">{initials(summary?.club.name ?? BRAND.name)}</span>
          <span className="min-w-0 flex-1 truncate font-heading font-bold tracking-[0.005em] lg:in-[.side-collapsed]:hidden">{summary?.club.name ?? BRAND.name}</span>
          <Icon name="chevronDown" size={16} className="shrink-0 text-muted-foreground lg:in-[.side-collapsed]:hidden" />
        </button>
        <NavList groups={groups} badgeFor={badgeFor} />
        {summary && (showStations || showShift) && (
          <div className="mx-3 mb-2.5 flex flex-none flex-col gap-2 rounded-[var(--radius-sm)] border border-border bg-surface-2 p-3 in-[.side-collapsed]:hidden [@media(max-height:760px)]:hidden" aria-label="Коротко о клубе">
            {showStations && summary.stations.total > 0 && (
              <div className="flex flex-col gap-1.5">
                <span className="flex items-baseline justify-between gap-2 text-[12.5px] text-muted-foreground">
                  Зал занят
                  <b className="text-[13px] text-foreground tabular-nums">
                    {summary.stations.busy}/{summary.stations.total}
                  </b>
                </span>
                <span className="block h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden>
                  <i className="block h-full rounded-[inherit] bg-[linear-gradient(90deg,var(--accent),var(--card))] transition-[width] duration-600 ease-[var(--ease,ease)]" style={{ width: `${(summary.stations.busy / summary.stations.total) * 100}%` }} />
                </span>
              </div>
            )}
            {canAny('reports.view') && summary.today && (
              <div className="flex items-baseline justify-between gap-2 text-[12.5px] text-muted-foreground">
                Выручка сегодня <b className="text-[13px] text-money-in tabular-nums">{short(summary.today.revenue)}</b>
              </div>
            )}
            {showShift && (
              <div className="flex items-baseline justify-between gap-2 text-[12.5px] text-muted-foreground">
                Смена
                <b className={`text-[13px] tabular-nums ${summary.shift ? 'text-money-in' : 'text-foreground'}`}>{summary.shift ? `с ${formatTime(summary.shift.openedAt)}` : 'закрыта'}</b>
              </div>
            )}
          </div>
        )}
        <button
          type="button"
          className="flex shrink-0 items-center gap-2.5 border-t border-border px-4 py-3 text-left hover:bg-surface-2 lg:in-[.side-collapsed]:justify-center lg:in-[.side-collapsed]:px-0"
          onClick={() => setUserMenu(true)}
          title="Аккаунт"
        >
          <Avatar tone="solid" size="sm"><AvatarFallback>{initials(user?.fullName || user?.username || '?')}</AvatarFallback></Avatar>
          <span className="flex min-w-0 flex-col lg:in-[.side-collapsed]:hidden">
            <span className="truncate font-semibold">{user?.fullName || user?.username}</span>
            <span className="text-[12px] text-muted-foreground">{user ? ROLE_LABELS[user.role] : ''}</span>
          </span>
        </button>
      </aside>

      <div className="print:ml-0! lg:ml-[var(--side-w)] lg:min-w-0 lg:[transition:margin-left_0.18s_ease]">
      <header className={appHeader}>
        <div className={hdrRow}>
          {/* Значок меню прижат к той же линии, что и содержимое страницы (кнопка шире значка) */}
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" className={cn(hdrBtn, '-ml-2.5')} onClick={toggleMenu} aria-label={collapsed ? 'Показать меню' : 'Меню'}>
                <Icon name="menu" size={24} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{collapsed ? 'Показать меню' : 'Меню'}</TooltipContent>
          </Tooltip>
          <div className={hdrTitle}>
            <div className={hdrSection}>{title}</div>
            <div className={hdrSub}>
              <button
                type="button"
                className={cn(hdrClub, 'inline-flex max-w-full items-center gap-0.5 text-left')}
                // Меню бизнесов — у владельца и администратора; у сотрудника один бизнес
                onClick={() => (user?.role === 'owner' || user?.role === 'admin' ? setBizMenu(true) : undefined)}
                aria-label="Мои бизнесы"
              >
                <span className="truncate">{summary?.club.name ?? BRAND.name}</span>
                {businesses.length > 1 && <Icon name="chevronDown" size={16} className="shrink-0" />}
              </button>
              {showShift && (
                <span className={cn('inline-flex cursor-pointer items-center gap-[5px] whitespace-nowrap', shift ? 'text-money-in' : 'text-money-debt')} onClick={() => navigate('/shift')} role="link">
                  <span className={cn('size-[7px] rounded-full', shift ? 'bg-money-in shadow-[0_0_0_3px_var(--in-soft)]' : 'bg-money-debt')} />
                  {/* На узком телефоне — без слова «Смена», чтобы название бизнеса не обрезалось */}
                  {summary ? <><span className="max-[420px]:hidden">Смена </span>{shift ? 'открыта' : 'закрыта'}</> : '…'}
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            className={cn(
              hdrBtn,
              'inline-flex w-auto items-center gap-2 px-2.5 text-muted-foreground hover:bg-surface-2 hover:text-foreground lg:h-[38px] lg:min-w-[220px] lg:justify-start lg:border lg:border-border lg:bg-card',
            )}
            onClick={() => setSearching(true)}
            aria-label="Поиск (Ctrl+K)"
            title="Поиск (Ctrl+K)"
          >
            <Icon name="search" size={20} />
            <span className="hidden items-center gap-2 text-[13px] font-semibold lg:inline-flex lg:flex-1 lg:justify-between [&_kbd]:rounded-[6px] [&_kbd]:border [&_kbd]:border-border-strong [&_kbd]:bg-surface-2 [&_kbd]:px-1.5 [&_kbd]:py-px [&_kbd]:font-mono [&_kbd]:text-[11px] [&_kbd]:text-muted-foreground">
              Поиск<kbd>Ctrl K</kbd>
            </span>
          </button>
          <div className="font-mono text-[14px] tracking-[-0.01em] text-muted-foreground tabular-nums max-[381px]:hidden lg:order-4 lg:hidden">{clock}</div>
          <Avatar asChild tone="solid" size="sm" className="lg:hidden">
            <button type="button" onClick={() => setUserMenu(true)} aria-label="Пользователь">
              {initials(user?.fullName || user?.username || '?')}
            </button>
          </Avatar>
        </div>
        <div className="mx-auto flex max-w-[1100px] gap-2 overflow-x-auto px-4 pt-1 pb-2.5 [scrollbar-width:none] lg:order-3 lg:m-0 lg:max-w-none lg:flex-1 lg:px-0 lg:py-2.5 [&::-webkit-scrollbar]:hidden lg:[&>:first-child]:ml-auto">
          {summary ? (
            <>
              {showStations && (
                <button type="button" className={cn(kpiChip, summary.stations.timeUp > 0 && 'border-money-out')} onClick={() => navigate('/stations')}>
                  <Icon name="grid" size={16} />
                  занято <b>{summary.stations.busy}/{summary.stations.total}</b>
                  {summary.stations.timeUp > 0 && <span className="font-semibold text-money-out">время вышло: {summary.stations.timeUp}</span>}
                  {summary.stations.paused > 0 && <span className="font-semibold text-pause">пауза: {summary.stations.paused}</span>}
                </button>
              )}
              {showShift && (
                <>
                  <button type="button" className={kpiChip} onClick={() => navigate('/shift')}>
                    <Icon name="chart" size={16} />
                    выручка смены <b>{shift ? short(shift.revenue) : '—'}</b>
                  </button>
                  <button type="button" className={kpiChip} onClick={() => navigate('/shift')}>
                    <Icon name="cash" size={16} />
                    в кассе <b>{shift ? short(shift.expectedCash) : '—'}</b>
                  </button>
                </>
              )}
              {hasModule('debts') && canAny('debts.manage', 'reports.view') && (
                <>
                  <button type="button" className={kpiChip} onClick={() => navigate('/debtors')}>
                    <Icon name="debt" size={16} />
                    долги <b>{short(summary.debts.total)}</b>
                  </button>
                  {summary.debts.dueCount > 0 && (
                    <button type="button" className={cn(kpiChip, 'border-money-out')} onClick={() => navigate('/debtors')}>
                      <Icon name="phone" size={16} />
                      позвонить <b>{summary.debts.dueCount}</b>
                    </button>
                  )}
                </>
              )}
            </>
          ) : (
            <span className={cn(kpiChip, 'border-dashed')}>загрузка сводки…</span>
          )}
        </div>
        {!online && (
          <div className="flex items-center justify-center gap-2 bg-[var(--debt-soft)] px-3 py-1.5 text-[13px] text-money-debt lg:order-5 lg:-mx-7 lg:basis-full">
            <Icon name="wifiOff" size={16} /> Нет связи — данные могут быть устаревшими
          </div>
        )}
      </header>

      <div className="grid place-items-center overflow-hidden text-muted-foreground [transition:height_0.15s] print:hidden!" style={{ height: pulling ? 44 : pullDy * 0.5 }} aria-hidden={!pulling && !pullDy}>
        {(pulling || pullDy > 20) && <Icon name="refresh" size={20} className={pulling || pullDy > 75 ? 'animate-refresh' : ''} />}
      </div>

      {searching && <GlobalSearch pages={groups.flatMap((g) => g.items)} onClose={() => setSearching(false)} />}
      <main className={appMain}>
        {/* Только прозрачность: сдвиг (transform) сломал бы окна и панели с position: fixed внутри раздела */}
        <div key={location.pathname} className="animate-page motion-reduce:animate-none">
          <ErrorBoundary resetKey={location.pathname}>
            <Outlet />
          </ErrorBoundary>
        </div>
      </main>
      </div>

      <nav
        className="fixed inset-x-0 bottom-0 z-30 flex justify-center border-t border-border bg-[rgba(17,23,34,0.96)] pb-[var(--safe-b)] backdrop-blur-[12px] print:hidden! in-data-[theme=light]:bg-[rgba(255,255,255,0.96)] lg:hidden"
        aria-label="Основные разделы"
      >
        {tabs.map((t) => {
          const b = badgeFor(t.to);
          return (
            <NavLink
              key={t.to}
              to={t.to}
              end={t.to === '/'}
              className="relative flex h-[var(--tabbar-h)] max-w-[140px] min-w-0 flex-1 flex-col items-center justify-center gap-[3px] px-0.5 text-[11px] font-semibold text-muted-foreground no-underline [transition:color_0.2s] [&.active]:text-primary [&.active]:before:absolute [&.active]:before:top-0 [&.active]:before:left-1/2 [&.active]:before:-ml-3.5 [&.active]:before:h-[3px] [&.active]:before:w-7 [&.active]:before:rounded-b-[3px] [&.active]:before:bg-primary [&.active]:before:shadow-[0_0_10px_var(--accent)] [&.active]:before:content-['']"
            >
              <span className="relative">
                <Icon name={t.icon} size={24} />
                {b && <span className={cn(tabBadge, BADGE_TONE[b.tone])}>{b.n}</span>}
              </span>
              <span className="max-w-full truncate">{t.label}</span>
            </NavLink>
          );
        })}
      </nav>

      {drawer && (
        <div className="fixed inset-0 z-60 animate-fade bg-[rgba(0,0,0,0.55)] in-data-[theme=light]:bg-[rgba(15,22,35,0.4)]" onClick={() => setDrawer(false)}>
          <aside
            className="absolute inset-y-0 left-0 flex w-[min(320px,86vw)] animate-drawer flex-col border-r border-border bg-card pt-[env(safe-area-inset-top,0px)]"
            onClick={(e) => e.stopPropagation()}
            aria-label="Меню"
          >
            <div className="flex items-start justify-between border-b border-border pt-4 pr-3 pb-3 pl-[18px]">
              <div className="min-w-0">
                <button type="button" className="flex max-w-full items-center gap-1 text-left font-heading text-[18px] font-bold tracking-[0.005em]" onClick={() => { setDrawer(false); setBizMenu(true); }}>
                  <span className="truncate">{summary?.club.name ?? BRAND.name}</span>
                  <Icon name="chevronDown" size={16} className="shrink-0 text-muted-foreground" />
                </button>
                <div className="mt-0.5 text-[13px] text-muted-foreground">
                  {user?.fullName || user?.username} · {user ? ROLE_LABELS[user.role] : ''}
                </div>
              </div>
              <button type="button" className={hdrBtn} onClick={() => setDrawer(false)} aria-label="Закрыть меню">
                <Icon name="close" size={24} />
              </button>
            </div>
            <NavList groups={groups} badgeFor={badgeFor} />
            <div className="border-t border-border px-[18px] pt-3 pb-[calc(12px+var(--safe-b))] text-[12px] text-faint">v2.0</div>
          </aside>
        </div>
      )}

      {bizMenu && <BusinessSwitcher onClose={() => setBizMenu(false)} />}

      {userMenu && user && (
        <Sheet title="Аккаунт" onClose={() => setUserMenu(false)}>
          <div className={userCard}>
            <Avatar tone="solid" size="lg"><AvatarFallback>{initials(user.fullName || user.username)}</AvatarFallback></Avatar>
            <div>
              <div className={userName}>{user.fullName || user.username}</div>
              <div className="text-muted-foreground">
                {user.username} · {ROLE_LABELS[user.role]}
              </div>
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <button type="button" className={menuItem} onClick={() => { setUserMenu(false); setBizMenu(true); }}>
              <Icon name="store" size={20} />
              <span className="flex-1">Мои бизнесы</span>
              {businesses.length > 1 && <Badge>{businesses.length}</Badge>}
            </button>
            <button
              type="button"
              className={menuItem}
              onClick={() => {
                const t = theme === 'dark' ? 'light' : 'dark';
                setTheme(t);
                setThemeState(t);
              }}
            >
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={20} />
              <span>{theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'}</span>
            </button>
            <button type="button" className={menuItem} onClick={() => { setUserMenu(false); navigate('/settings?tab=account'); }}>
              <Icon name="lock" size={20} />
              <span>Сменить пароль</span>
            </button>
            <button
              type="button"
              className={cn(menuItem, 'text-money-out')}
              onClick={async () => {
                setUserMenu(false);
                const r = await confirm({ title: 'Выйти из аккаунта?', confirmText: 'Выйти', danger: true });
                if (r.ok) {
                  await logout();
                  navigate('/login', { replace: true });
                }
              }}
            >
              <Icon name="logout" size={20} />
              <span>Выйти</span>
            </button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
