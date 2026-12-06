import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuthStore } from '@/features/auth';

interface PrivateRouteProps {
  children: ReactNode;
  requireAdmin?: boolean;
  /**
   * Страница работника (свои заключения, мастер). Администратор заключения не
   * создаёт и не правит: его ведём в админку, а из мастера — на просмотр.
   */
  workerOnly?: boolean;
}

/** Куда вести администратора со страницы работника. */
export function adminFallback(pathname: string) {
  const wizard = /^\/report\/([^/]+)$/.exec(pathname);
  return wizard && wizard[1] !== 'new' ? `/report/${wizard[1]}/view` : '/admin';
}

export const CHANGE_PASSWORD_PATH = '/change-password';

function PrivateRoute({ children, requireAdmin = false, workerOnly = false }: PrivateRouteProps) {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const user = useAuthStore((state) => state.user);
  const { pathname } = useLocation();

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  // С временным паролем — только страница смены пароля (сервер проверяет то же).
  if (user?.must_change_password && pathname !== CHANGE_PASSWORD_PATH) {
    return <Navigate to={CHANGE_PASSWORD_PATH} replace />;
  }

  if (workerOnly && user?.role === 'admin') {
    return <Navigate to={adminFallback(pathname)} replace />;
  }

  if (requireAdmin && user?.role !== 'admin') {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
}

export default PrivateRoute;
