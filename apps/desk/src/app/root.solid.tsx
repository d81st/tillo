import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Navigate,
  Outlet,
  RouterProvider,
  useRouterState,
  type AnyRoute,
} from '@tanstack/solid-router';
import { createEffect, createMemo, createSignal, ErrorBoundary, Match, on, onCleanup, onMount, Show, Suspense, Switch, type Component, type JSX } from 'solid-js';
import { unwrap } from 'solid-js/store';
import { applyBrand, loginPath } from '@/shared/brand.look';
import { rpc } from '@/shared/rpc';
import { MONEY_TOPICS } from '../shared/live.topics';
import { screens, type ScreenPage } from '../shared/screens';
import type { ModuleKey, Permission, Summary } from '../shared/types';
import { ShellContext, type Shell, type ShellAuth, type ShellLocation } from '../solid/shell';
import { createLiveQuery, prefetchLive } from '../solid/shared/hooks';
import { EmptyState, Skeleton } from '../solid/shared/ui';
import { changeSite, SiteLine, SiteVeil, StartSign } from '../solid/shared/ui/wait.solid';
import AppShell, { registerPageRefresh } from './AppShell.solid';
import { ConfirmHost, confirm } from './confirm.solid';
import IdleGuard from './IdleGuard.solid';
import { registerScreens } from './modules';
import { ScreenError } from './ScreenError.solid';
import { session } from './session';
import { Toaster, toast } from './toast.solid';
import { Devtools } from './devtools';
import { newBuildReady } from '../shared/update';

/**
 * Корень приложения на Solid (учебник, глава 26): маршруты TanStack Router из реестра экранов (shared/screens.ts),
 * проверки входа и прав, сводка бизнеса для шапки и оболочка (solid/shell.ts) для страниц.
 */

// Экраны ядра и модулей — в реестр до первого маршрута
registerScreens();

const PAGES = screens().flatMap((s) => s.pages ?? []);
const permsOf = (p: ScreenPage): Permission[] | undefined => (typeof p.perms === 'function' ? p.perms() : p.perms);
/** Адрес из описания экрана (/m/:token) → путь маршрута TanStack (/m/$token) */
const routePath = (p: string) => p.replace(/:([A-Za-z]\w*)/g, '$$$1');

/** Ожидание кода страницы: на весь экран (вход, окна без шапки) или на месте раздела (шапка и меню остаются) */
const ScreenSpinner = () => (
  <div class="start" role="status" aria-label="Загрузка">
    <StartSign />
  </div>
);
const [opening, setOpening] = createSignal(0);
/** Раздел открывается, а его код ещё едет: бледные строки на его месте и полоса сверху (раньше место было пустым) */
function PageOpening() {
  setOpening((n) => n + 1);
  onCleanup(() => setOpening((n) => n - 1));
  return <Skeleton lines={6} />;
}

/* ---------------------------- Сводка бизнеса и обновление раздела ---------------------------- */

/** Что меняет сводку: деньги, смена, долги, клиенты, точки и брони, остатки (на исходе) */
const SUMMARY_TOPICS = [...MONEY_TOPICS, 'customers', 'stations', 'settings'];
// Без сравнения: данные сводки обновляются в хранилище на месте (тот же объект), а оболочке важно каждое обновление —
// по нему модули подают сигналы («время вышло» на столе)
const [summary, setSummary] = createSignal<Summary | null>(null, { equals: false });
let refreshSummary: () => Promise<void> = async () => {};

/**
 * Сводка клуба для шапки и значков: живые данные (продажа, оплата, смена, долг, бронь на другом устройстве) —
 * сразу; опрос — для того, что наступает по часам («время вышло», «бронь опаздывает»): с точками раз в 10 секунд,
 * без них — раз в 30.
 */
function SummaryQuery(props: { ms: number }) {
  // Поля частей отраслей (точки, брони) сервер собирает по реестру модулей — их описывает экран (Summary)
  const q = createLiveQuery({ queryKey: ['summary'], fetch: () => rpc.reports.summary() as Promise<Summary>, topics: SUMMARY_TOPICS, pollMs: props.ms, refreshMs: props.ms });
  // Каждый ответ сервера (updatedAt) — новое значение для оболочки
  createEffect(on(q.updatedAt, () => setSummary(q.data())));
  refreshSummary = q.refresh;
  onCleanup(() => {
    setSummary(null);
    refreshSummary = async () => {};
  });
  return null;
}
/** Вид программы: логотип и цвет бизнеса. Поменяли в настройках или подключили услугу — вид сменится сам */
function BrandScope() {
  const q = createLiveQuery({ queryKey: ['brand.mine'], fetch: () => rpc.brand.mine(), topics: ['brand', 'settings'] });
  createEffect(on(q.updatedAt, () => q.data() && applyBrand(structuredClone(unwrap(q.data()!.brand)))));
  return null;
}
function SummaryScope() {
  const fast = () => screens().some((s) => s.fastSummary && session.hasModule(s.module as ModuleKey));
  return <Show when={fast() ? 10000 : 30000} keyed>{(ms) => <SummaryQuery ms={ms} />}</Show>;
}

/* ---------------------------------- Проверки страниц ---------------------------------- */

/** Раздел доступен этому сотруднику: модуль включён и право есть */
const allowed = (page: ScreenPage) => {
  const perms = permsOf(page) ?? [];
  return (!page.module || session.hasModule(page.module)) && (!perms.length || session.canAny(...perms));
};

function Guarded(props: { page: ScreenPage; children: JSX.Element }) {
  const perms = () => permsOf(props.page) ?? [];
  return (
    <Switch fallback={props.children}>
      <Match when={props.page.module && !session.hasModule(props.page.module)}>
        <EmptyState
          icon="lock"
          title="Модуль выключен"
          text={session.can('settings.manage') ? 'Включите его в Настройки → Модули.' : 'Его может включить владелец в настройках клуба.'}
        />
      </Match>
      <Match when={perms().length && !session.canAny(...perms())}>
        <EmptyState icon="lock" title="Нет доступа" text="Попросите владельца выдать право на этот раздел." />
      </Match>
    </Switch>
  );
}

/* --------------------------------------- Маршруты --------------------------------------- */

const pageOf = (load: () => Promise<{ default: Component }>) => lazyRouteComponent(load);
const LoginPage = pageOf(() => import('../core/auth/auth.login.page.solid'));
const BrandLoginPage = pageOf(() => import('../core/brand/brand.login.page.solid'));
const DevicePairPage = pageOf(() => import('../core/auth/auth.device.page.solid'));
const RegisterPage = pageOf(() => import('../core/auth/auth.register.page.solid'));
const ChangePasswordPage = pageOf(() => import('../core/auth/auth.password.page.solid'));
const PlatformPage = pageOf(() => import('../core/platform/platform.page.solid'));
const OnboardingPage = pageOf(() => import('../core/auth/auth.onboarding.page.solid'));
const PultPage = pageOf(() => import('@modules/pult/pult.page.solid'));

const rootRoute = createRootRoute({ component: Root, notFoundComponent: () => <Navigate to="/" replace /> });

/** Вход, подключение кассы, регистрация: тому, кто уже вошёл, — сразу в приложение */
const guest = (path: string, Page: Component) =>
  createRoute({
    getParentRoute: () => rootRoute,
    path,
    staticData: { guest: true },
    pendingComponent: ScreenSpinner,
    component: () => (
      <Show when={!session.user()} fallback={<Navigate to="/" replace />}>
        <Page />
      </Show>
    ),
  });

/** Страницы без шапки и меню (пречек, меню по QR, тестовая оплата); public — открываются и без входа */
const bareRoutes = PAGES.filter((p) => p.bare).map((p) => {
  const Page = pageOf(p.load);
  return createRoute({ getParentRoute: () => rootRoute, path: routePath(p.path), staticData: { guest: !!p.public }, pendingComponent: ScreenSpinner, component: Page });
});

/** Разделы в оболочке: шапка, меню, нижние вкладки */
const shellRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'shell',
  pendingComponent: PageOpening,
  component: () => (
    <AppShell>
      <Outlet />
    </AppShell>
  ),
});

const homeRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/',
  component: () => {
    // Мастер салона, повар, официант — сразу к своей работе: куда — решает модуль; остальным — пульт
    const home = createMemo(() => {
      const u = session.user();
      return u ? screens().map((s) => s.home?.(u)).find((x): x is string => !!x) : undefined;
    });
    return (
      <Show when={home()} fallback={<PultPage />}>
        {(to) => <Navigate to={to()} replace />}
      </Show>
    );
  },
});

const shellPages = PAGES.filter((p) => !p.bare).map((p) => {
  const Page = pageOf(p.load);
  return createRoute({
    getParentRoute: () => shellRoute,
    path: routePath(p.path),
    // Данные раздела — заранее и без ожидания: страница присоединится к идущему запросу (общий кэш, createLiveQuery)
    loader: () => {
      if (p.prefetch && session.user() && allowed(p)) for (const d of p.prefetch) prefetchLive(d);
    },
    component: () => (
      <Guarded page={p}>
        <Page />
      </Guarded>
    ),
  });
});

const reportRedirect = createRoute({ getParentRoute: () => shellRoute, path: '/report', component: () => <Navigate to="/reports" replace /> });

const routeTree = rootRoute.addChildren([
  guest('/login', LoginPage),
  guest('/b/$slug', BrandLoginPage),
  guest('/device', DevicePairPage),
  guest('/register', RegisterPage),
  ...bareRoutes,
  shellRoute.addChildren([homeRoute, ...shellPages, reportRedirect] as AnyRoute[]),
] as AnyRoute[]);

const router = createRouter({
  routeTree,
  // Параметры адреса — обычные строки (?tab=account), как читают их страницы, без JSON-кавычек TanStack по умолчанию
  parseSearch: (s) => Object.fromEntries(new URLSearchParams(s.startsWith('?') ? s.slice(1) : s)),
  stringifySearch: (o) => {
    const q = new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)])).toString();
    return q ? `?${q}` : '';
  },
  // Код раздела подгружается заранее, когда на ссылку навели мышь или поставили фокус
  defaultPreload: 'intent',
  // Ожидание кода показывается сразу и не задерживается — как Suspense у прежней оболочки
  defaultPendingComponent: PageOpening,
  defaultPendingMs: 0,
  defaultPendingMinMs: 0,
});


/* ---------------------------------- Оболочка для страниц ---------------------------------- */

type LooseNavigate = (o: Record<string, unknown>) => Promise<void>;

function navigate(to: string, opts?: { replace?: boolean; state?: unknown }): void {
  const u = new URL(to, window.location.href);
  // На сервере новая сборка: переход — полной загрузкой страницы, вкладка получает новую версию (shared/update.ts)
  if (newBuildReady() && u.pathname !== window.location.pathname && !opts?.state) {
    if (opts?.replace) window.location.replace(u.href);
    else window.location.assign(u.href);
    return;
  }
  void (router.navigate as unknown as LooseNavigate)({
    to: u.pathname,
    search: Object.fromEntries(u.searchParams),
    hash: u.hash ? u.hash.slice(1) : undefined,
    replace: opts?.replace,
    state: opts?.state ? () => opts.state : undefined,
  });
}

function Root() {
  const loc = useRouterState({ select: (s) => s.location });
  const guestPage = useRouterState({ select: (s) => s.matches.some((m) => (m.staticData as { guest?: boolean } | undefined)?.guest) });
  const auth = createMemo<ShellAuth>(() => ({ user: session.user(), can: session.can, canAny: session.canAny, hasModule: session.hasModule }));
  const location = createMemo<ShellLocation>(() => {
    const l = loc();
    return { pathname: l.pathname, search: l.searchStr, hash: l.hash ? `#${l.hash}` : '', state: l.state };
  });
  const shell: Shell = {
    auth,
    location,
    summary,
    navigate,
    preload: (to) => {
      const u = new URL(to, window.location.href);
      void (router.preloadRoute as unknown as LooseNavigate)({ to: u.pathname }).catch(() => {});
    },
    toast,
    confirm,
    refreshSummary: () => refreshSummary(),
    // Обновить раздел (жест «потянуть вниз») и сводку вместе
    setPageRefresh: (fn) => registerPageRefresh(fn ? async () => void (await Promise.all([fn(), refreshSummary()])) : null),
    switchBusiness: (id, to) => changeSite('Открываю другой бизнес…', () => session.switchBusiness(id, to), { reload: true }),
    enterBusiness: (token, to) => changeSite('Открываю бизнес…', () => session.enterBusiness(token, to), { reload: true }),
    login: session.login,
    loginCode: session.loginCode,
    logout: () => changeSite('Выхожу…', session.logout),
    reloadUser: session.reloadUser,
  };
  const u = () => session.user();
  // Знак из index.html убираем здесь, где приложение уже рисует своё: в «экране загрузки» он мог бы остаться навсегда
  onMount(() => document.getElementById('start')?.remove());
  return (
    <ShellContext.Provider value={shell}>
      <SiteLine opening={opening() > 0} />
      <SiteVeil />
      <ErrorBoundary fallback={(err, reset) => <ScreenError full error={err} reset={reset} />}>
        <Suspense fallback={<ScreenSpinner />}>
        <Switch>
          <Match when={session.loading()}>
            <ScreenSpinner />
          </Match>
          <Match when={!u()}>
            <Show when={guestPage()} fallback={<Navigate to={loginPath()} replace />}>
              <Outlet />
            </Show>
          </Match>
          {/* Временный пароль: сначала свой пароль, потом всё остальное */}
          <Match when={u()!.mustChangePassword}>
            <ChangePasswordPage />
          </Match>
          {/* Администратор системы видит только свою панель */}
          <Match when={u()!.role === 'superadmin'}>
            <PlatformPage />
          </Match>
          {/* Новый клуб: владелец сначала выбирает название и модули */}
          <Match when={u()!.role === 'owner' && !u()!.onboardingDone}>
            <OnboardingPage />
          </Match>
          <Match when={u()}>
            <SummaryScope />
            <BrandScope />
            <Outlet />
          </Match>
        </Switch>
        </Suspense>
      </ErrorBoundary>
      <IdleGuard />
      <Toaster />
      <ConfirmHost />
      <Show when={Devtools}>
        {(D) => {
          const Tools = D();
          return (
            <Suspense>
              <Tools router={router} />
            </Suspense>
          );
        }}
      </Show>
    </ShellContext.Provider>
  );
}

export function App() {
  return <RouterProvider router={router} />;
}
