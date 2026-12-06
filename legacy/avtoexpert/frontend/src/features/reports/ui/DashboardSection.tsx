import { AppAlert } from '@/components/ui/app-alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import type { DashboardSectionState } from '../hooks/useDashboard';
import { ReportCard } from './ReportCard';

export interface DashboardSectionProps {
  title: string;
  emptyText: string;
  section: DashboardSectionState;
  onDelete: (reportId: string) => void | Promise<void>;
  isDeletePending: boolean;
}

const SKELETON_CARDS = 4;

/** Titled grid of report cards with its own skeleton, empty state and pagination. */
export function DashboardSection({
  title,
  emptyText,
  section,
  onDelete,
  isDeletePending,
}: DashboardSectionProps) {
  const { reports, pagination, page, setPage, isInitialLoading, error, status } = section;
  const total = pagination?.total ?? reports.length;

  return (
    <section className="mb-6" data-testid={`dashboard-section-${status}`}>
      <h3 className="text-base font-semibold text-foreground mb-2">
        {title} <span className="text-muted-foreground font-normal">({total})</span>
      </h3>

      {isInitialLoading ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: SKELETON_CARDS }).map((_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static fixed-length loading skeletons never reorder
            <Skeleton key={i} className="h-36 w-full" />
          ))}
        </div>
      ) : error ? (
        <AppAlert type="error" message={error} />
      ) : reports.length === 0 ? (
        <Card className="text-center">
          <CardContent className="pt-6">
            <p className="text-muted-foreground">{emptyText}</p>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {reports.map((report) => (
              <ReportCard
                key={report.id}
                report={report}
                onDelete={onDelete}
                isDeletePending={isDeletePending}
              />
            ))}
          </div>

          {pagination && pagination.totalPages > 1 && (
            <div className="mt-4 flex justify-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                ← Назад
              </Button>
              <span className="px-4 py-2 text-sm text-muted-foreground">
                Страница {page} из {pagination.totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= pagination.totalPages}
                onClick={() => setPage(page + 1)}
              >
                Вперёд →
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export default DashboardSection;
