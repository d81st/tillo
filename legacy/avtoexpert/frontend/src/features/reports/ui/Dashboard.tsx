import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import AppLayout from '@/app/routing/AppLayout';
import { Button } from '@/components/ui/button';
import { notify } from '@/shared/notifications/notify';
import { useDashboard } from '../hooks/useDashboard';
import { DashboardSearchBar } from './DashboardSearchBar';
import { DashboardSection } from './DashboardSection';

type DashboardLocationState = { justGenerated?: boolean } | null;

function Dashboard() {
  const navigate = useNavigate();
  const location = useLocation();
  const justGenerated = Boolean((location.state as DashboardLocationState)?.justGenerated);

  const {
    incomplete,
    complete,
    isFetching,
    searchQuery,
    handleClearSearch,
    handleDeleteReport,
    isDeletePending,
    register,
  } = useDashboard();

  // One-shot success toast after generation; the history state is cleared so a
  // page refresh does not repeat it.
  useEffect(() => {
    if (!justGenerated) return;
    notify.success('Заключение успешно сгенерировано');
    navigate(location.pathname, { replace: true, state: null });
  }, [justGenerated, navigate, location.pathname]);

  const total = (incomplete.pagination?.total ?? 0) + (complete.pagination?.total ?? 0);

  return (
    <AppLayout>
      <div
        data-testid="dashboard-header"
        className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6"
      >
        <div>
          <h2 className="text-xl font-semibold text-foreground">Мои заключения</h2>
          <p className="text-sm text-muted-foreground mt-1">Всего: {total}</p>
        </div>
        <Button onClick={() => navigate('/report/new')} size="lg">
          + Создать заключение
        </Button>
      </div>

      <DashboardSearchBar
        register={register}
        isFetching={isFetching}
        searchQuery={searchQuery}
        onClear={handleClearSearch}
      />

      <DashboardSection
        title="Не до конца заполненные"
        emptyText="Нет черновиков в работе"
        section={incomplete}
        onDelete={handleDeleteReport}
        isDeletePending={isDeletePending}
      />

      <DashboardSection
        title="Заполненные"
        emptyText="Нет заполненных заключений"
        section={complete}
        onDelete={handleDeleteReport}
        isDeletePending={isDeletePending}
      />
    </AppLayout>
  );
}

export default Dashboard;
