import { Navigate, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useAuth } from './shared/auth';
import { PageRefreshProvider, SummaryProvider } from './shared/summary';
import { EmptyState, spinner } from './shared/ui';
import { loginPage } from './components/shell';
import type { ModuleKey, Permission } from './shared/types';
import AppShell from './components/AppShell';
import LoginPage from './pages/LoginPage';
import PultPage from './pages/PultPage';
import SalonPage from './pages/SalonPage';
import StationsPage from './pages/StationsPage';
import BarPage from './pages/BarPage';
import ShiftPage from './pages/ShiftPage';
import ReportsPage from './pages/ReportsPage';
import HistoryPage from './pages/HistoryPage';
import BookingsPage from './pages/BookingsPage';
import DebtorsPage from './pages/DebtorsPage';
import ExpensesPage from './pages/ExpensesPage';
import CustomersPage from './pages/CustomersPage';
import StaffPage from './pages/StaffPage';
import AuditPage from './pages/AuditPage';
import SettingsPage from './pages/SettingsPage';
import ChangePasswordPage from './pages/ChangePasswordPage';
import PlatformPage from './pages/PlatformPage';
import OnboardingPage from './pages/OnboardingPage';
import BusinessesPage from './pages/BusinessesPage';
import CafePage from './pages/CafePage';
import KitchenPage from './pages/KitchenPage';
import PrintOrderPage from './pages/PrintOrderPage';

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
