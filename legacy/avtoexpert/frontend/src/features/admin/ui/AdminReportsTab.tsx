import { ArrowRightLeft, Download, Eye, Loader2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import { AppAlert } from '@/components/ui/app-alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { DatePicker } from '@/components/ui/date-picker';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { documentService, EditedBadge } from '@/features/reports';
import { getStatusConfig } from '@/lib/status-variants';
import { useIsolatedField } from '@/shared/form/useIsolatedField';
import { formatDate } from '@/shared/lib/formatters';
import { notify } from '@/shared/notifications/notify';
import { useAdminCreatorsQuery, useAdminReportsQuery } from '../model/adminQueries';
import type { AdminReport, AdminReportsQueryParams } from '../types';
import { TransferReportDialog } from './TransferReportDialog';

interface SearchForm {
  search: string;
}

/**
 * Isolated search input.
 *
 * Registering through `useIsolatedField` keeps each keystroke confined to this
 * field's own subtree: the uncontrolled native handler updates the DOM `value`
 * without a parent `setState`, so typing never re-renders the reports table, the
 * pagination controls, or the surrounding form buttons.
 */
function ReportSearchField() {
  const field = useIsolatedField<SearchForm>('search');
  return (
    <Input
      type="text"
      placeholder="Поиск по номеру, госномеру, владельцу..."
      className="flex-1"
      {...field}
    />
  );
}

/** Состояние заключения в фильтре: статус заполнения или выдачи. */
type StateFilter = 'all' | 'incomplete' | 'complete' | 'issued' | 'edited';

const STATE_OPTIONS: { value: StateFilter; label: string }[] = [
  { value: 'all', label: 'Все заключения' },
  { value: 'incomplete', label: 'В работе' },
  { value: 'complete', label: 'Заполнено' },
  { value: 'issued', label: 'Скачано (выдано)' },
  { value: 'edited', label: 'Изменено после скачивания' },
];

interface Filters {
  creatorId: string;
  state: StateFilter;
  dateFrom: string;
  dateTo: string;
}

const NO_FILTERS: Filters = { creatorId: 'all', state: 'all', dateFrom: '', dateTo: '' };

/**
 * Фильтры общего списка живут, пока открыт сайт: открыли заключение, вернулись
 * «К списку» — фильтры те же.
 */
const remembered: { filters: Filters; search: string; page: number } = {
  filters: NO_FILTERS,
  search: '',
  page: 1,
};

function toQuery(f: Filters): AdminReportsQueryParams {
  return {
    creatorId: f.creatorId === 'all' ? undefined : f.creatorId,
    status: f.state === 'incomplete' || f.state === 'complete' ? f.state : undefined,
    issue: f.state === 'issued' || f.state === 'edited' ? f.state : undefined,
    dateFrom: f.dateFrom || undefined,
    // «по» раньше «с» — не отправлять, пока не исправят.
    dateTo: f.dateTo && (!f.dateFrom || f.dateTo >= f.dateFrom) ? f.dateTo : undefined,
  };
}

/**
 * Все заключения офиса с фильтрами (работник, состояние, даты заключения).
 * С `creatorId` — заключения одного работника (карточка работника): фильтр и
 * столбец «Работник» не нужны.
 */
export default function AdminReportsTab({ creatorId: fixedCreatorId }: { creatorId?: string }) {
  const navigate = useNavigate();
  const [currentPage, setCurrentPage] = useState(fixedCreatorId ? 1 : remembered.page);
  const [searchQuery, setSearchQuery] = useState(fixedCreatorId ? '' : remembered.search);
  const [filters, setFilters] = useState<Filters>(
    fixedCreatorId ? { ...NO_FILTERS, creatorId: fixedCreatorId } : remembered.filters,
  );
  useEffect(() => {
    if (!fixedCreatorId)
      Object.assign(remembered, { filters, search: searchQuery, page: currentPage });
  }, [fixedCreatorId, filters, searchQuery, currentPage]);
  const creatorsQuery = useAdminCreatorsQuery();
  const showCreator = !fixedCreatorId;
  const changeFilter = (patch: Partial<Filters>) => {
    setCurrentPage(1);
    setFilters((f) => ({ ...f, ...patch }));
  };
  const filtered =
    filters.state !== 'all' ||
    Boolean(filters.dateFrom || filters.dateTo) ||
    (!fixedCreatorId && filters.creatorId !== 'all');
  const [transferring, setTransferring] = useState<AdminReport | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  // Скачивание администратором не отмечает документ выданным (см. сервер).
  const download = async (report: AdminReport) => {
    setDownloadingId(report.id);
    try {
      await documentService.downloadDocument(
        `/api/reports/${report.id}/download`,
        `report_${report.reportNumber || report.id}.docx`,
      );
    } catch (err) {
      notify.error((err as Error).message);
    } finally {
      setDownloadingId(null);
    }
  };
  const formMethods = useForm<SearchForm>({
    defaultValues: { search: searchQuery },
  });
  const { handleSubmit, reset } = formMethods;
  const reportsQuery = useAdminReportsQuery({
    page: currentPage,
    search: searchQuery || undefined,
    limit: 20,
    ...toQuery(filters),
  });
  const reports = reportsQuery.data?.data ?? [];
  const pagination = reportsQuery.data?.pagination ?? null;
  const error = reportsQuery.error instanceof Error ? reportsQuery.error.message : null;

  const statusBadges = (report: AdminReport) => {
    const { variant, label } = getStatusConfig(report.status);
    return (
      <div className="flex flex-wrap gap-1">
        <Badge variant={variant}>{label}</Badge>
        {report.editedAfterIssue && <EditedBadge issuedAt={report.issuedAt} />}
      </div>
    );
  };

  const actions = (report: AdminReport) => (
    <div className="flex flex-wrap gap-1">
      <Button variant="ghost" size="sm" onClick={() => navigate(`/report/${report.id}/view`)}>
        <Eye />
        Открыть
      </Button>
      {report.status === 'complete' && (
        <Button
          variant="ghost"
          size="sm"
          disabled={downloadingId === report.id}
          onClick={() => void download(report)}
        >
          {downloadingId === report.id ? <Loader2 className="animate-spin" /> : <Download />}
          Скачать
        </Button>
      )}
      <Button variant="ghost" size="sm" onClick={() => setTransferring(report)}>
        <ArrowRightLeft />
        Передать
      </Button>
    </div>
  );

  const onSearch = handleSubmit(({ search }) => {
    setCurrentPage(1);
    setSearchQuery(search.trim());
  });

  const handleClearSearch = () => {
    reset({ search: '' });
    setCurrentPage(1);
    setSearchQuery('');
  };

  if (reportsQuery.isLoading) {
    return (
      <div className="space-y-3">
        {Array.from({ length: 5 }).map((_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: static fixed-length loading skeletons never reorder
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    );
  }

  if (error) {
    return <AppAlert type="error" message={error} onClose={() => void reportsQuery.refetch()} />;
  }

  return (
    <>
      <FormProvider {...formMethods}>
        <form onSubmit={onSearch} className="mb-4 flex flex-col gap-2 sm:flex-row">
          <ReportSearchField />
          <Button type="submit" variant="outline" disabled={reportsQuery.isFetching}>
            {reportsQuery.isFetching && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Найти
          </Button>
          {searchQuery && (
            <Button type="button" variant="outline" onClick={handleClearSearch}>
              Сбросить
            </Button>
          )}
        </form>
      </FormProvider>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto] lg:items-end">
        {showCreator && (
          <div className="col-span-2 flex flex-col gap-1.5 sm:col-span-1">
            <Label htmlFor="filter-creator">Работник</Label>
            <Select value={filters.creatorId} onValueChange={(v) => changeFilter({ creatorId: v })}>
              <SelectTrigger id="filter-creator" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Все работники</SelectItem>
                {(creatorsQuery.data ?? []).map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.full_name}
                    {c.disabled_at ? ' (отключён)' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="col-span-2 flex flex-col gap-1.5 sm:col-span-1">
          <Label htmlFor="filter-state">Состояние</Label>
          <Select
            value={filters.state}
            onValueChange={(v) => changeFilter({ state: v as StateFilter })}
          >
            <SelectTrigger id="filter-state" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STATE_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="filter-from">Дата заключения с</Label>
          <DatePicker
            id="filter-from"
            value={filters.dateFrom}
            onChange={(v) => changeFilter({ dateFrom: v })}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="filter-to">по</Label>
          <DatePicker
            id="filter-to"
            value={filters.dateTo}
            invalid={Boolean(
              filters.dateFrom && filters.dateTo && filters.dateTo < filters.dateFrom,
            )}
            onChange={(v) => changeFilter({ dateTo: v })}
          />
        </div>
        {filtered && (
          <Button
            variant="ghost"
            className="col-span-2 lg:col-span-1"
            onClick={() =>
              changeFilter(
                fixedCreatorId ? { ...NO_FILTERS, creatorId: fixedCreatorId } : NO_FILTERS,
              )
            }
          >
            <X />
            Сбросить фильтры
          </Button>
        )}
      </div>

      {pagination && (
        <p className="mb-2 text-sm text-muted-foreground">
          Найдено: {pagination.total}
          {reportsQuery.isFetching && <Loader2 className="ml-2 inline size-4 animate-spin" />}
        </p>
      )}

      {reports.length === 0 ? (
        <Card className="text-center">
          <CardContent className="pt-6">
            <p className="text-muted-foreground">Заключения не найдены</p>
          </CardContent>
        </Card>
      ) : (
        <>
          <ul className="space-y-2 sm:hidden">
            {reports.map((report) => (
              <li key={report.id}>
                <Card className="gap-2 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{report.reportNumber || '—'}</span>
                    <span className="text-sm text-muted-foreground">
                      {formatDate(report.reportDate)}
                    </span>
                  </div>
                  {statusBadges(report)}
                  <p className="text-sm text-muted-foreground">
                    {showCreator && `Работник: ${report.creatorName || '—'} · `}
                    {report.licensePlate || '—'} · {report.ownerName || '—'}
                  </p>
                  {actions(report)}
                </Card>
              </li>
            ))}
          </ul>
          <div className="hidden sm:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>№</TableHead>
                  <TableHead>Дата</TableHead>
                  <TableHead>Статус</TableHead>
                  {showCreator && <TableHead>Работник</TableHead>}
                  <TableHead>Госномер</TableHead>
                  <TableHead>Владелец авто</TableHead>
                  <TableHead>Действия</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {reports.map((report) => (
                  <TableRow key={report.id}>
                    <TableCell className="whitespace-nowrap font-medium">
                      {report.reportNumber || '-'}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatDate(report.reportDate)}
                    </TableCell>
                    <TableCell>{statusBadges(report)}</TableCell>
                    {showCreator && <TableCell>{report.creatorName || '-'}</TableCell>}
                    <TableCell>{report.licensePlate || '-'}</TableCell>
                    <TableCell>{report.ownerName || '-'}</TableCell>
                    <TableCell>{actions(report)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {pagination && pagination.totalPages > 1 && (
            <div className="mt-4 flex justify-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((page) => page - 1)}
              >
                ←
              </Button>
              <span className="px-4 py-2 text-sm text-muted-foreground">
                {currentPage} из {pagination.totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={currentPage >= pagination.totalPages}
                onClick={() => setCurrentPage((page) => page + 1)}
              >
                →
              </Button>
            </div>
          )}
        </>
      )}
      <TransferReportDialog report={transferring} onClose={() => setTransferring(null)} />
    </>
  );
}
