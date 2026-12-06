import { MonitorSmartphone, ShieldCheck } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { authService, useAuthStore } from '@/features/auth';

interface AppLayoutProps {
  children: ReactNode;
  title?: string;
  subtitle?: string;
  headerActions?: ReactNode;
}

export default function AppLayout({
  children,
  title = 'AvtoExpert Pro',
  subtitle = 'Управление заключениями об экспертизе',
  headerActions,
}: AppLayoutProps) {
  const user = useAuthStore((s) => s.user);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  // С временным паролем другие страницы закрыты — и кнопки к ним не нужны.
  const canNavigate = !user?.must_change_password;
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const handleLogout = async () => {
    // Идемпотентность: повторные клики игнорируются, пока идёт logout.
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    try {
      // Локальный logout сработает
      // даже при сетевой/серверной ошибке (внутри authService.logout).
      await authService.logout();
    } finally {
      navigate('/login');
    }
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 sm:py-4 flex justify-between items-center gap-3">
          <div className="min-w-0">
            <h1 className="brand-title text-xl sm:text-2xl font-bold text-foreground">{title}</h1>
            <p className="page-subtitle mt-1 text-sm hidden sm:block">{subtitle}</p>
          </div>
          <div className="flex items-center gap-2 sm:gap-4 shrink-0">
            <span className="hidden sm:inline text-foreground font-medium whitespace-nowrap max-w-[9rem] truncate">
              {user?.full_name}
            </span>
            {headerActions}
            {canNavigate && user?.role === 'admin' && !pathname.startsWith('/admin') && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => navigate('/admin')}
                title="Админка: сотрудники, все заключения, шаблон"
                aria-label="Админка"
              >
                <ShieldCheck />
                <span className="hidden sm:inline">Админка</span>
              </Button>
            )}
            {canNavigate && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => navigate('/devices')}
                title="Устройства и пароль"
                aria-label="Устройства"
              >
                <MonitorSmartphone />
                <span className="hidden sm:inline">Устройства</span>
              </Button>
            )}
            <Button onClick={handleLogout} disabled={isLoggingOut} variant="destructive" size="sm">
              Выйти
            </Button>
          </div>
        </div>
      </header>
      <main className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-8">{children}</main>
    </div>
  );
}
