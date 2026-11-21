import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from '../shared/auth';
import { PageRefreshProvider, SummaryProvider } from '../shared/summary';
import { EmptyState, spinner } from '../shared/ui';
import { loginPage } from './shell';
import type { ModuleKey, Permission } from '../shared/types';
import AppShell from './AppShell';

const LoginPage = lazy(() => import('../features/auth/auth.login.page'));
const DevicePairPage = lazy(() => import('../features/auth/auth.device.page'));
const RegisterPage = lazy(() => import('../features/auth/auth.register.page'));
const PultPage = lazy(() => import('../features/pult/pult.page'));
const SalonPage = lazy(() => import('../features/salon/salon.page'));
const StationsPage = lazy(() => import('../features/stations/stations.page'));
const BarPage = lazy(() => import('../features/bar/bar.page'));
const StockCountPage = lazy(() => import('../features/bar/bar.count.page'));
const ShiftPage = lazy(() => import('../features/shift/shift.page'));
const ReportsPage = lazy(() => import('../features/reports/reports.page'));
const HistoryPage = lazy(() => import('../features/stations/stations.history.page'));
const BookingsPage = lazy(() => import('../features/bookings/bookings.page'));
const DebtorsPage = lazy(() => import('../features/debts/debts.page'));
const ExpensesPage = lazy(() => import('../features/expenses/expenses.page'));
const CustomersPage = lazy(() => import('../features/customers/customers.page'));
const StaffPage = lazy(() => import('../features/staff/staff.page'));
const PayrollPage = lazy(() => import('../features/payroll/payroll.page'));
const TournamentsPage = lazy(() => import('../features/tournaments/tournaments.page'));
const AuditPage = lazy(() => import('../features/audit/audit.page'));
const SettingsPage = lazy(() => import('../features/settings/settings.page'));
const ChangePasswordPage = lazy(() => import('../features/auth/auth.password.page'));
const PlatformPage = lazy(() => import('../features/platform/platform.page'));
const OnboardingPage = lazy(() => import('../features/auth/auth.onboarding.page'));
const BusinessesPage = lazy(() => import('../features/platform/platform.businesses.page'));
const CafePage = lazy(() => import('../features/cafe/cafe.page'));
const KitchenPage = lazy(() => import('../features/cafe/cafe.kitchen.page'));
const WaitersPage = lazy(() => import('../features/cafe/cafe.waiters.page'));
const PrintOrderPage = lazy(() => import('../features/cafe/cafe.print.page'));
const MenuQrPrintPage = lazy(() => import('../features/cafe/cafe.qr.page'));
const PublicMenuPage = lazy(() => import('../features/cafe/cafe.menu.page'));
const TestPayPage = lazy(() => import('../features/payments/payments.test.page'));
const ShopPage = lazy(() => import('../features/shop/shop.page'));
const DeliveryPage = lazy(() => import('../features/delivery/delivery.page'));
const HotelPage = lazy(() => import('../features/hotel/hotel.page'));
const SchoolPage = lazy(() => import('../features/school/school.page'));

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

/** Клиенты с долгами и историей — тем, кто работает с деньгами клиентов (как на сервере) */
const CUSTOMER_PERMS: Permission[] = [
  'session.start', 'session.close', 'bar.sell', 'debts.manage', 'debts.approve', 'reports.view', 'settings.manage',
  'visits.manage', 'visits.pay', 'orders.pay', 'shop.manage', 'shop.pay', 'hotel.manage', 'hotel.pay', 'school.manage', 'school.pay',
];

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
          <Route path="/m/:token" element={<PublicMenuPage />} />
          <Route path="/pay/test/:token" element={<TestPayPage />} />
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

  return (
    <SummaryProvider>
      <PageRefreshProvider>
        <Routes>
          {/* Пречек — без шапки и меню: только лента для печати */}
          <Route path="/print/order/:id" element={<Screen><PrintOrderPage /></Screen>} />
          <Route path="/print/menu-qr" element={<Screen><MenuQrPrintPage /></Screen>} />
          <Route path="/m/:token" element={<Screen><PublicMenuPage /></Screen>} />
          <Route path="/pay/test/:token" element={<Screen><TestPayPage /></Screen>} />
          <Route element={<AppShell />}>
            {/* Мастер салона работает со своими записями — пульт ему не нужен */}
            <Route
              path="/"
              element={
                user.role === 'master' ? <Navigate to={user.modules.includes('school') && !user.modules.includes('salon') ? '/school' : '/salon'} replace /> : user.role === 'cook' ? <Navigate to="/kitchen" replace /> : user.role === 'waiter' ? <Navigate to="/cafe" replace /> : <Page><PultPage /></Page>
              }
            />
            <Route path="/cafe" element={<ModuleGuard module="cafe"><Guard perms={['orders.manage', 'orders.pay', 'reports.view']}><Page><CafePage /></Page></Guard></ModuleGuard>} />
            <Route path="/kitchen" element={<ModuleGuard module="cafe"><Guard perms={['kitchen.view', 'orders.manage', 'reports.view']}><Page><KitchenPage /></Page></Guard></ModuleGuard>} />
            <Route path="/waiters" element={<ModuleGuard module="cafe"><Guard perms={['reports.view', 'orders.manage']}><Page><WaitersPage /></Page></Guard></ModuleGuard>} />
            <Route path="/salon" element={<ModuleGuard module="salon"><Page><SalonPage /></Page></ModuleGuard>} />
            <Route path="/stations" element={<ModuleGuard module="stations"><Page><StationsPage /></Page></ModuleGuard>} />
            <Route path="/bar" element={<ModuleGuard module="bar"><Page><BarPage /></Page></ModuleGuard>} />
            <Route path="/stock-count" element={<ModuleGuard module="bar"><Guard perms={['bar.sell', 'bar.manage']}><Page><StockCountPage /></Page></Guard></ModuleGuard>} />
            <Route path="/shop" element={<ModuleGuard module="shop"><Guard perms={['shop.manage', 'shop.pay', 'reports.view']}><Page><ShopPage /></Page></Guard></ModuleGuard>} />
            <Route path="/delivery" element={<ModuleGuard module="delivery"><Guard perms={['delivery.manage', 'shop.manage', 'reports.view']}><Page><DeliveryPage /></Page></Guard></ModuleGuard>} />
            <Route path="/school" element={<ModuleGuard module="school"><Guard perms={['school.manage', 'school.pay', 'school.own', 'reports.view']}><Page><SchoolPage /></Page></Guard></ModuleGuard>} />
            <Route path="/hotel" element={<ModuleGuard module="hotel"><Guard perms={['hotel.manage', 'hotel.pay', 'reports.view']}><Page><HotelPage /></Page></Guard></ModuleGuard>} />
            <Route path="/shift" element={<ModuleGuard module="shifts"><Page><ShiftPage /></Page></ModuleGuard>} />
            <Route path="/reports" element={<Guard perms={['reports.view']}><Page><ReportsPage /></Page></Guard>} />
            <Route path="/history" element={<ModuleGuard module="stations"><Guard perms={['session.start', 'session.close', 'session.void', 'reports.view']}><Page><HistoryPage /></Page></Guard></ModuleGuard>} />
            <Route path="/tournaments" element={<ModuleGuard module="stations"><Guard perms={['tournaments.manage', 'session.start', 'session.close', 'reports.view']}><Page><TournamentsPage /></Page></Guard></ModuleGuard>} />
            <Route path="/bookings" element={<ModuleGuard module="bookings"><Page><BookingsPage /></Page></ModuleGuard>} />
            <Route path="/debtors" element={<ModuleGuard module="debts"><Guard perms={['debts.manage', 'reports.view']}><Page><DebtorsPage /></Page></Guard></ModuleGuard>} />
            <Route path="/expenses" element={<ModuleGuard module="expenses"><Guard perms={['expenses.manage', 'reports.view']}><Page><ExpensesPage /></Page></Guard></ModuleGuard>} />
            <Route path="/customers" element={<Guard perms={CUSTOMER_PERMS}><Page><CustomersPage /></Page></Guard>} />
            <Route path="/staff" element={<Guard perms={['staff.manage']}><Page><StaffPage /></Page></Guard>} />
            <Route path="/payroll" element={<Guard perms={['payroll.manage']}><Page><PayrollPage /></Page></Guard>} />
            <Route path="/audit" element={<Guard perms={['audit.view']}><Page><AuditPage /></Page></Guard>} />
            <Route path="/settings" element={<Page><SettingsPage /></Page>} />
            <Route path="/businesses" element={<Page><BusinessesPage /></Page>} />
            <Route path="/report" element={<Navigate to="/reports" replace />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </PageRefreshProvider>
    </SummaryProvider>
  );
}
