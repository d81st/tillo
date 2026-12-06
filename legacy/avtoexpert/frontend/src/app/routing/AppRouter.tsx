import { Loader2 } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import ErrorBoundary from '@/app/errors/ErrorBoundary';
import { useAuthSession } from '@/features/auth';
import PrivateRoute from './PrivateRoute';

const Dashboard = lazy(() => import('@/features/reports/ui/Dashboard'));
const ReportPage = lazy(() => import('@/features/reports/ui/ReportPage'));
const ReportView = lazy(() => import('@/features/reports/ui/ReportView'));
const AdminPage = lazy(() => import('@/features/admin/ui/AdminPage'));
const CreatorCardPage = lazy(() => import('@/features/admin/ui/CreatorCardPage'));
const Login = lazy(() => import('@/features/auth/ui/Login'));
const DevicesPage = lazy(() => import('@/features/auth/ui/DevicesPage'));
const ChangePasswordPage = lazy(() => import('@/features/auth/ui/ChangePasswordPage'));
const NotFound = lazy(() => import('./NotFound'));

function PageLoader({ message }: { message: string }) {
  return (
    <div className="flex flex-col items-center justify-center min-h-[400px]">
      <Loader2 className="h-8 w-8 animate-spin text-primary" />
      <p className="mt-4 text-muted-foreground">{message}</p>
    </div>
  );
}

export default function AppRouter() {
  const { isAuthenticated, isInitializing } = useAuthSession();

  if (isInitializing) {
    return <PageLoader message="Загрузка..." />;
  }

  return (
    <ErrorBoundary>
      <Suspense fallback={<PageLoader message="Загрузка страницы..." />}>
        <Routes>
          <Route
            path="/login"
            element={isAuthenticated ? <Navigate to="/" replace /> : <Login />}
          />
          <Route
            path="/"
            element={
              <PrivateRoute workerOnly>
                <Dashboard />
              </PrivateRoute>
            }
          />
          <Route
            path="/report/new"
            element={
              <PrivateRoute workerOnly>
                <ReportPage />
              </PrivateRoute>
            }
          />
          <Route
            path="/report/:id"
            element={
              <PrivateRoute workerOnly>
                <ReportPage />
              </PrivateRoute>
            }
          />
          <Route
            path="/report/:id/view"
            element={
              <PrivateRoute>
                <ReportView />
              </PrivateRoute>
            }
          />
          <Route
            path="/devices"
            element={
              <PrivateRoute>
                <DevicesPage />
              </PrivateRoute>
            }
          />
          <Route
            path="/change-password"
            element={
              <PrivateRoute>
                <ChangePasswordPage />
              </PrivateRoute>
            }
          />
          <Route
            path="/admin"
            element={
              <PrivateRoute requireAdmin>
                <AdminPage />
              </PrivateRoute>
            }
          />
          <Route
            path="/admin/creators/:id"
            element={
              <PrivateRoute requireAdmin>
                <CreatorCardPage />
              </PrivateRoute>
            }
          />
          <Route path="/404" element={<NotFound />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}
