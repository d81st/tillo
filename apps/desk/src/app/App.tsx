import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from '../shared/auth';
import { PageRefreshProvider, SummaryProvider } from '../shared/summary';
import { EmptyState, spinner } from '../shared/ui';
import { screens, type ScreenPage } from '../shared/screens';
import { loginPage } from './shell';
import type { ModuleKey, Permission } from '../shared/types';
import AppShell from './AppShell';
import { registerScreens } from './modules';
import { solidPage } from '../solid/page';

// Экраны ядра и модулей — в реестр до первого маршрута
registerScreens();

const LoginPage = lazy(solidPage(() => import('../core/auth/auth.login.page.solid')));
const DevicePairPage = lazy(solidPage(() => import('../core/auth/auth.device.page.solid')));
const RegisterPage = lazy(solidPage(() => import('../core/auth/auth.register.page.solid')));
const PultPage = lazy(solidPage(() => import('@modules/pult/pult.page.solid')));
const ChangePasswordPage = lazy(solidPage(() => import('../core/auth/auth.password.page.solid')));
const PlatformPage = lazy(solidPage(() => import('../core/platform/platform.page.solid')));
const OnboardingPage = lazy(solidPage(() => import('../core/auth/auth.onboarding.page.solid')));

/** Страницы модулей (ядра и отраслей) из реестра экрана; код каждой грузится, только когда её открыли */
const PAGES = screens()
  .flatMap((s) => s.pages ?? [])
  .map((p) => ({ ...p, Component: lazy(p.load) }));

const permsOf = (p: ScreenPage): Permission[] | undefined => (typeof p.perms === 'function' ? p.perms() : p.perms);

function Screen({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className={loginPage}>
          <span className={spinner} style={{ width: 32, height: 32 }} aria-label="Загрузка" />
        </div>
      }
    >
      {children}
    </Suspense>
  );
}

/** Спиннер только вместо экрана: оболочка и меню остаются на месте */
function Page({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<div className="flex flex-1 items-center justify-center py-16"><span className={spinner} aria-label="Загрузка" /></div>}>
      {children}
    </Suspense>
  );
}

function Guard({ perms, children }: { perms: Permission[]; children: ReactNode }) {
  const { canAny } = useAuth();
  if (!canAny(...perms)) return <EmptyState icon="lock" title="Нет доступа" text="Попросите владельца выдать право на этот раздел." />;
  return <>{children}</>;
}

/** Раздел выключенного модуля: объясняем, где включить */
function ModuleGuard({ module, children }: { module: ModuleKey; children: ReactNode }) {
  const { hasModule, can } = useAuth();
  if (!hasModule(module)) {
    return (
      <EmptyState
        icon="lock"
        title="Модуль выключен"
        text={can('settings.manage') ? 'Включите его в Настройки → Модули.' : 'Его может включить владелец в настройках клуба.'}
      />
    );
  }
  return <>{children}</>;
}

export default function App() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className={loginPage}>
        <span className={spinner} style={{ width: 32, height: 32 }} aria-label="Загрузка" />
      </div>
    );
  }

  if (!user) {
    return (
      <Screen>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/device" element={<DevicePairPage />} />
          <Route path="/register" element={<RegisterPage />} />
          {PAGES.filter((p) => p.public).map(({ path, Component }) => (
            <Route key={path} path={path} element={<Component />} />
          ))}
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </Screen>
    );
  }

  // Временный пароль: сначала свой пароль, потом всё остальное
  if (user.mustChangePassword) return <Screen><ChangePasswordPage /></Screen>;
  // Администратор системы видит только регистрацию клубов
  if (user.role === 'superadmin') return <Screen><PlatformPage /></Screen>;
  // Новый клуб: владелец сначала выбирает название и модули
  if (user.role === 'owner' && !user.onboardingDone) return <Screen><OnboardingPage /></Screen>;

  // Мастер салона, повар, официант — сразу к своей работе: куда — решает модуль; остальным — пульт
  const home = screens().map((s) => s.home?.(user)).find((x): x is string => !!x);
  const guarded = (p: (typeof PAGES)[number]) => {
    let el: ReactNode = <Page><p.Component /></Page>;
    const perms = permsOf(p);
    if (perms?.length) el = <Guard perms={perms}>{el}</Guard>;
    if (p.module) el = <ModuleGuard module={p.module}>{el}</ModuleGuard>;
    return el;
  };

  return (
    <SummaryProvider>
      <PageRefreshProvider>
        <Routes>
          {/* Пречек, меню по QR, тестовая оплата — без шапки и меню */}
          {PAGES.filter((p) => p.bare).map(({ path, Component }) => (
            <Route key={path} path={path} element={<Screen><Component /></Screen>} />
          ))}
          <Route element={<AppShell />}>
            <Route path="/" element={home ? <Navigate to={home} replace /> : <Page><PultPage /></Page>} />
            {PAGES.filter((p) => !p.bare).map((p) => (
              <Route key={p.path} path={p.path} element={guarded(p)} />
            ))}
            <Route path="/report" element={<Navigate to="/reports" replace />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </PageRefreshProvider>
    </SummaryProvider>
  );
}
