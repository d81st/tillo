import { Navigate, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useAuth } from './shared/auth';
import { PageRefreshProvider, SummaryProvider } from './shared/summary';
import { EmptyState } from './shared/ui';
import type { Permission } from './shared/types';
import AppShell from './components/AppShell';
import LoginPage from './pages/LoginPage';
import PultPage from './pages/PultPage';
import StationsPage from './pages/StationsPage';
import BarPage from './pages/BarPage';
import ShiftPage from './pages/ShiftPage';
import ReportsPage from './pages/ReportsPage';
import HistoryPage from './pages/HistoryPage';
import DebtorsPage from './pages/DebtorsPage';
import ExpensesPage from './pages/ExpensesPage';
import CustomersPage from './pages/CustomersPage';
import StaffPage from './pages/StaffPage';
import AuditPage from './pages/AuditPage';
import SettingsPage from './pages/SettingsPage';
import ChangePasswordPage from './pages/ChangePasswordPage';
import PlatformPage from './pages/PlatformPage';

function Guard({ perms, children }: { perms: Permission[]; children: ReactNode }) {
  const { canAny } = useAuth();
  if (!canAny(...perms)) return <EmptyState icon="lock" title="Нет доступа" text="Попросите владельца выдать право на этот раздел." />;
  return <>{children}</>;
}

export default function App() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="login-page">
        <span className="spinner" style={{ width: 32, height: 32 }} aria-label="Загрузка" />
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

  return (
    <SummaryProvider>
      <PageRefreshProvider>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/" element={<PultPage />} />
            <Route path="/stations" element={<StationsPage />} />
            <Route path="/bar" element={<BarPage />} />
            <Route path="/shift" element={<ShiftPage />} />
            <Route path="/reports" element={<Guard perms={['reports.view']}><ReportsPage /></Guard>} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/debtors" element={<Guard perms={['debts.manage', 'reports.view']}><DebtorsPage /></Guard>} />
            <Route path="/expenses" element={<Guard perms={['expenses.manage', 'reports.view']}><ExpensesPage /></Guard>} />
            <Route path="/customers" element={<CustomersPage />} />
            <Route path="/staff" element={<Guard perms={['staff.manage']}><StaffPage /></Guard>} />
            <Route path="/audit" element={<Guard perms={['audit.view']}><AuditPage /></Guard>} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/report" element={<Navigate to="/reports" replace />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </PageRefreshProvider>
    </SummaryProvider>
  );
}
