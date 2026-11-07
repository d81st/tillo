import { Navigate, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useAuth } from '../shared/auth';
import { PageRefreshProvider, SummaryProvider } from '../shared/summary';
import { EmptyState, spinner } from '../shared/ui/index';
import { loginPage } from './shell';
import type { ModuleKey, Permission } from '../shared/types';
import AppShell from './AppShell';
import LoginPage from '../features/auth/login-page';
import PultPage from '../features/pult/page';
import SalonPage from '../features/salon/page';
import StationsPage from '../features/stations/page';
import BarPage from '../features/bar/page';
import ShiftPage from '../features/shift/page';
import ReportsPage from '../features/reports/page';
import HistoryPage from '../features/stations/history-page';
import BookingsPage from '../features/bookings/page';
import DebtorsPage from '../features/debts/page';
import ExpensesPage from '../features/expenses/page';
import CustomersPage from '../features/customers/page';
import StaffPage from '../features/staff/page';
import AuditPage from '../features/audit/page';
import SettingsPage from '../features/settings/page';
import ChangePasswordPage from '../features/auth/password-page';
import PlatformPage from '../features/platform/page';
import OnboardingPage from '../features/auth/onboarding-page';
import BusinessesPage from '../features/platform/businesses-page';
import CafePage from '../features/cafe/page';
import KitchenPage from '../features/cafe/kitchen-page';
import PrintOrderPage from '../features/cafe/print-page';
import ShopPage from '../features/shop/page';
import DeliveryPage from '../features/delivery/page';
import HotelPage from '../features/hotel/page';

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
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  // Временный пароль: сначала свой пароль, потом всё остальное
  if (user.mustChangePassword) return <ChangePasswordPage />;
  // Администратор системы видит только регистрацию клубов
  if (user.role === 'superadmin') return <PlatformPage />;
  // Новый клуб: владелец сначала выбирает название и модули
  if (user.role === 'owner' && !user.onboardingDone) return <OnboardingPage />;

  return (
    <SummaryProvider>
      <PageRefreshProvider>
        <Routes>
          {/* Пречек — без шапки и меню: только лента для печати */}
          <Route path="/print/order/:id" element={<PrintOrderPage />} />
          <Route element={<AppShell />}>
            {/* Мастер салона работает со своими записями — пульт ему не нужен */}
            <Route
              path="/"
              element={
                user.role === 'master' ? <Navigate to="/salon" replace /> : user.role === 'cook' ? <Navigate to="/kitchen" replace /> : user.role === 'waiter' ? <Navigate to="/cafe" replace /> : <PultPage />
              }
            />
            <Route path="/cafe" element={<ModuleGuard module="cafe"><Guard perms={['orders.manage', 'orders.pay', 'reports.view']}><CafePage /></Guard></ModuleGuard>} />
            <Route path="/kitchen" element={<ModuleGuard module="cafe"><Guard perms={['kitchen.view', 'orders.manage', 'reports.view']}><KitchenPage /></Guard></ModuleGuard>} />
            <Route path="/salon" element={<ModuleGuard module="salon"><SalonPage /></ModuleGuard>} />
            <Route path="/stations" element={<ModuleGuard module="stations"><StationsPage /></ModuleGuard>} />
            <Route path="/bar" element={<ModuleGuard module="bar"><BarPage /></ModuleGuard>} />
            <Route path="/shop" element={<ModuleGuard module="shop"><Guard perms={['shop.manage', 'shop.pay', 'reports.view']}><ShopPage /></Guard></ModuleGuard>} />
            <Route path="/delivery" element={<ModuleGuard module="delivery"><Guard perms={['delivery.manage', 'shop.manage', 'reports.view']}><DeliveryPage /></Guard></ModuleGuard>} />
            <Route path="/hotel" element={<ModuleGuard module="hotel"><Guard perms={['hotel.manage', 'hotel.pay', 'reports.view']}><HotelPage /></Guard></ModuleGuard>} />
            <Route path="/shift" element={<ModuleGuard module="shifts"><ShiftPage /></ModuleGuard>} />
            <Route path="/reports" element={<Guard perms={['reports.view']}><ReportsPage /></Guard>} />
            <Route path="/history" element={<ModuleGuard module="stations"><HistoryPage /></ModuleGuard>} />
            <Route path="/bookings" element={<ModuleGuard module="bookings"><BookingsPage /></ModuleGuard>} />
            <Route path="/debtors" element={<ModuleGuard module="debts"><Guard perms={['debts.manage', 'reports.view']}><DebtorsPage /></Guard></ModuleGuard>} />
            <Route path="/expenses" element={<ModuleGuard module="expenses"><Guard perms={['expenses.manage', 'reports.view']}><ExpensesPage /></Guard></ModuleGuard>} />
            <Route path="/customers" element={<CustomersPage />} />
            <Route path="/staff" element={<Guard perms={['staff.manage']}><StaffPage /></Guard>} />
            <Route path="/audit" element={<Guard perms={['audit.view']}><AuditPage /></Guard>} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/businesses" element={<BusinessesPage />} />
            <Route path="/report" element={<Navigate to="/reports" replace />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </PageRefreshProvider>
    </SummaryProvider>
  );
}
