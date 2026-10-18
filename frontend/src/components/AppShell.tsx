import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../shared/auth';
import { useNow, useOnline } from '../shared/hooks';
import GlobalSearch from './GlobalSearch';
import { Icon, type IconName } from '../shared/icons';
import { getTheme, setTheme, type Theme } from '../shared/theme';
import { formatNumber, formatTime, ROLE_LABELS, initials } from '../shared/format';
import { signalTimeUp, unlockAudio, usePageRefreshRunner, useSummary } from '../shared/summary';
import { Sheet, avatarLg, useConfirm, useToast } from '../shared/ui';
import type { ModuleKey, Permission } from '../shared/types';

interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  perms?: Permission[];
  module?: ModuleKey;
}

const TABS: NavItem[] = [
  { to: '/', label: 'Пульт', icon: 'home' },
  { to: '/stations', label: 'Столы', icon: 'grid', module: 'stations' },
  { to: '/bar', label: 'Бар', icon: 'cup', module: 'bar' },
  { to: '/shift', label: 'Смена', icon: 'shift', module: 'shifts' },
  { to: '/reports', label: 'Отчёты', icon: 'chart', perms: ['reports.view'] },
];

/** Если модулей мало, нижняя панель добирается разделами про долги и клиентов */
const TAB_FILLERS: NavItem[] = [
  { to: '/debtors', label: 'Должники', icon: 'debt', perms: ['debts.manage', 'reports.view'], module: 'debts' },
  { to: '/customers', label: 'Клиенты', icon: 'book' },
];

/** Все разделы по группам: боковое меню на компьютере и выдвижное меню на телефоне */
const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: 'Работа',
    items: [
      { to: '/', label: 'Пульт', icon: 'home' },
      { to: '/stations', label: 'Столы', icon: 'grid', module: 'stations' },
      { to: '/bookings', label: 'Брони', icon: 'calendar', module: 'bookings' },
      { to: '/bar', label: 'Бар', icon: 'cup', module: 'bar' },
      { to: '/shift', label: 'Смена', icon: 'shift', module: 'shifts' },
      { to: '/history', label: 'История', icon: 'history', module: 'stations' },
    ],
  },
  {
    title: 'Клиенты и деньги',
    items: [
      { to: '/debtors', label: 'Должники', icon: 'debt', perms: ['debts.manage', 'reports.view'], module: 'debts' },
      { to: '/customers', label: 'Клиенты', icon: 'book' },
      { to: '/expenses', label: 'Расходы', icon: 'wallet', perms: ['expenses.manage', 'reports.view'], module: 'expenses' },
      { to: '/reports', label: 'Отчёты', icon: 'chart', perms: ['reports.view'] },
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
const DESKTOP_QUERY = '(min-width: 1024px)';
const SIDE_KEY = 'gameclub_sidebar_collapsed';

function NavList({ groups, badgeFor }: { groups: Array<{ title: string; items: NavItem[] }>; badgeFor: (to: string) => { n: number; tone: string } | null }) {
  return (
    <nav className="drawer-nav">
      {groups.map((g) => (
        <div className="nav-group" key={g.title}>
          <div className="nav-group-title">{g.title}</div>
          {g.items.map((i) => {
            const b = badgeFor(i.to);
            return (
              <NavLink key={i.to} to={i.to} end={i.to === '/'} className="drawer-link" title={i.label}>
                <span className="nav-icon">
                  <Icon name={i.icon} size={20} />
                  {b && <span className={`tab-badge nav-dot tab-badge-${b.tone}`}>{b.n}</span>}
                </span>
                <span className="nav-label">{i.label}</span>
                {b && <span className={`tab-badge static nav-count tab-badge-${b.tone}`}>{b.n}</span>}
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
};

function short(n: number): string {
  if (Math.abs(n) >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + ' млн';
  if (Math.abs(n) >= 10_000) return Math.round(n / 1000) + ' тыс';
  return formatNumber(n);
}

export default function AppShell() {
  const { user, canAny, logout, hasModule } = useAuth();
  const { summary } = useSummary();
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

  const allowed = (i: NavItem) => (!i.perms || canAny(...i.perms)) && (!i.module || hasModule(i.module));
  const baseTabs = TABS.filter(allowed);
  const tabs = [...baseTabs];
  for (const f of TAB_FILLERS.filter(allowed)) if (tabs.length < 5) tabs.splice(tabs.length - (tabs.at(-1)?.to === '/reports' ? 1 : 0), 0, f);
  const groups = NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter(allowed) })).filter((g) => g.items.length > 0);
  const showShift = hasModule('shifts');
  const showStations = hasModule('stations');
  const title = SECTION_TITLES[location.pathname] ?? 'Game Club';

  // Сигнал «время вышло» из сводки (подстраховка к локальному отсчёту на карточках)
  useEffect(() => {
    summary?.timeUpSessions.forEach((t) => signalTimeUp(t.sessionId, t.stationName, toast.error));
  }, [summary, toast]);

  // Заголовок вкладки браузера: «⏰ PS 3» пока есть столы с истёкшим временем
  useEffect(() => {
    const up = summary?.timeUpSessions ?? [];
    document.title = up.length ? `⏰ ${up.map((u) => u.stationName).join(', ')} — Game Club` : `${title} — ${summary?.club.name ?? 'Game Club'}`;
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
      if (window.scrollY > 0 || document.body.classList.contains('sheet-open')) return;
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
    <div className={`app ${collapsed ? 'side-collapsed' : ''}`}>
      <aside className="sidebar" aria-label="Разделы">
        <div className="sidebar-brand">
          <span className="sidebar-logo">{initials(summary?.club.name ?? 'Game Club')}</span>
          <span className="sidebar-club">{summary?.club.name ?? 'Game Club'}</span>
        </div>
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
        <button type="button" className="sidebar-user" onClick={() => setUserMenu(true)} title="Аккаунт">
          <span className="sidebar-avatar">{initials(user?.fullName || user?.username || '?')}</span>
          <span className="sidebar-user-text">
            <span className="sidebar-user-name">{user?.fullName || user?.username}</span>
            <span className="sidebar-user-role">{user ? ROLE_LABELS[user.role] : ''}</span>
          </span>
        </button>
      </aside>

      <div className="app-body">
      <header className="app-header">
        <div className="hdr-row">
          <button type="button" className="hdr-btn" onClick={toggleMenu} aria-label={collapsed ? 'Показать меню' : 'Меню'} title="Меню">
            <Icon name="menu" size={24} />
          </button>
          <div className="hdr-title">
            <div className="hdr-section">{title}</div>
            <div className="hdr-sub">
              <span className="hdr-club">{summary?.club.name ?? 'Game Club'}</span>
              {showShift && (
                <span className={`shift-pill ${shift ? 'is-open' : 'is-closed'}`} onClick={() => navigate('/shift')} role="link">
                  <span className="dot" />
                  {summary ? (shift ? 'Смена открыта' : 'Смена закрыта') : '…'}
                </span>
              )}
            </div>
          </div>
          <button type="button" className="hdr-btn hdr-search" onClick={() => setSearching(true)} aria-label="Поиск (Ctrl+K)" title="Поиск (Ctrl+K)">
            <Icon name="search" size={20} />
            <span className="hdr-search-hint">Поиск<kbd>Ctrl K</kbd></span>
          </button>
          <div className="hdr-clock">{clock}</div>
          <button type="button" className="hdr-avatar" onClick={() => setUserMenu(true)} aria-label="Пользователь">
            {initials(user?.fullName || user?.username || '?')}
          </button>
        </div>
        <div className="hdr-kpis">
          {summary ? (
            <>
              {showStations && (
                <button type="button" className={`kpi-chip ${summary.stations.timeUp ? 'is-danger' : ''}`} onClick={() => navigate('/stations')}>
                  <Icon name="grid" size={16} />
                  занято <b>{summary.stations.busy}/{summary.stations.total}</b>
                  {summary.stations.timeUp > 0 && <span className="kpi-alert">время вышло: {summary.stations.timeUp}</span>}
                  {summary.stations.paused > 0 && <span className="font-semibold text-pause">пауза: {summary.stations.paused}</span>}
                </button>
              )}
              {showShift && (
                <>
                  <button type="button" className="kpi-chip" onClick={() => navigate('/shift')}>
                    <Icon name="chart" size={16} />
                    выручка смены <b>{shift ? short(shift.revenue) : '—'}</b>
                  </button>
                  <button type="button" className="kpi-chip" onClick={() => navigate('/shift')}>
                    <Icon name="cash" size={16} />
                    в кассе <b>{shift ? short(shift.expectedCash) : '—'}</b>
                  </button>
                </>
              )}
              {hasModule('debts') && canAny('debts.manage', 'reports.view') && (
                <>
                  <button type="button" className="kpi-chip" onClick={() => navigate('/debtors')}>
                    <Icon name="debt" size={16} />
                    долги <b>{short(summary.debts.total)}</b>
                  </button>
                  {summary.debts.dueCount > 0 && (
                    <button type="button" className="kpi-chip is-danger" onClick={() => navigate('/debtors')}>
                      <Icon name="phone" size={16} />
                      позвонить <b>{summary.debts.dueCount}</b>
                    </button>
                  )}
                </>
              )}
            </>
          ) : (
            <span className="kpi-chip is-ghost">загрузка сводки…</span>
          )}
        </div>
        {!online && (
          <div className="offline-bar">
            <Icon name="wifiOff" size={16} /> Нет связи — данные могут быть устаревшими
          </div>
        )}
      </header>

      <div className="pull-indicator" style={{ height: pulling ? 44 : pullDy * 0.5 }} aria-hidden={!pulling && !pullDy}>
        {(pulling || pullDy > 20) && <Icon name="refresh" size={20} className={pulling || pullDy > 75 ? 'spin' : ''} />}
      </div>

      {searching && <GlobalSearch pages={groups.flatMap((g) => g.items)} onClose={() => setSearching(false)} />}
      <main className="app-main">
        <div key={location.pathname} className="page-enter">
          <Outlet />
        </div>
      </main>
      </div>

      <nav className="tabbar" aria-label="Основные разделы">
        {tabs.map((t) => {
          const b = badgeFor(t.to);
          return (
            <NavLink key={t.to} to={t.to} end={t.to === '/'} className="tab">
              <span className="tab-icon">
                <Icon name={t.icon} size={24} />
                {b && <span className={`tab-badge tab-badge-${b.tone}`}>{b.n}</span>}
              </span>
              <span className="tab-label">{t.label}</span>
            </NavLink>
          );
        })}
      </nav>

      {drawer && (
        <div className="drawer-backdrop" onClick={() => setDrawer(false)}>
          <aside className="drawer" onClick={(e) => e.stopPropagation()} aria-label="Меню">
            <div className="drawer-head">
              <div>
                <div className="drawer-club">{summary?.club.name ?? 'Game Club'}</div>
                <div className="drawer-user">
                  {user?.fullName || user?.username} · {user ? ROLE_LABELS[user.role] : ''}
                </div>
              </div>
              <button type="button" className="hdr-btn" onClick={() => setDrawer(false)} aria-label="Закрыть меню">
                <Icon name="close" size={24} />
              </button>
            </div>
            <NavList groups={groups} badgeFor={badgeFor} />
            <div className="drawer-foot">v2.0</div>
          </aside>
        </div>
      )}

      {userMenu && user && (
        <Sheet title="Аккаунт" onClose={() => setUserMenu(false)}>
          <div className="user-card">
            <div className={avatarLg}>{initials(user.fullName || user.username)}</div>
            <div>
              <div className="user-name">{user.fullName || user.username}</div>
              <div className="muted">
                {user.username} · {ROLE_LABELS[user.role]}
              </div>
            </div>
          </div>
          <div className="menu-list">
            <button
              type="button"
              className="menu-item"
              onClick={() => {
                const t = theme === 'dark' ? 'light' : 'dark';
                setTheme(t);
                setThemeState(t);
              }}
            >
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={20} />
              <span>{theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'}</span>
            </button>
            <button type="button" className="menu-item" onClick={() => { setUserMenu(false); navigate('/settings?tab=account'); }}>
              <Icon name="lock" size={20} />
              <span>Сменить пароль</span>
            </button>
            <button
              type="button"
              className="menu-item is-danger"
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
