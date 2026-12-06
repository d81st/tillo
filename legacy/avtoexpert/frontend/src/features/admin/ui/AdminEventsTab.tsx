import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AppAlert } from '@/components/ui/app-alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { type ReportEventAction, ReportEventItem } from '@/features/reports';
import { useAdminCreatorsQuery, useAdminEventsQuery } from '../model/adminQueries';

const ACTION_OPTIONS: { value: ReportEventAction | 'all'; label: string }[] = [
  { value: 'all', label: 'Все действия' },
  { value: 'created', label: 'Создание' },
  { value: 'edited', label: 'Изменение' },
  { value: 'downloaded', label: 'Скачивание' },
  { value: 'transferred', label: 'Передача' },
  { value: 'deleted', label: 'Удаление' },
];

/**
 * Журнал действий по заключениям всего офиса: кто и когда создал, изменил,
 * скачал, передал, удалил (с причиной). Удалённые заключения остаются здесь.
 */
export default function AdminEventsTab() {
  const [page, setPage] = useState(1);
  const [creatorId, setCreatorId] = useState('all');
  const [action, setAction] = useState<ReportEventAction | 'all'>('all');
  const creatorsQuery = useAdminCreatorsQuery();
  const query = useAdminEventsQuery({
    page,
    creatorId: creatorId === 'all' ? undefined : creatorId,
    action: action === 'all' ? undefined : action,
  });
  const events = query.data?.data ?? [];
  const pagination = query.data?.pagination;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:max-w-2xl">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="events-creator">Работник (владелец заключения)</Label>
          <Select
            value={creatorId}
            onValueChange={(v) => {
              setPage(1);
              setCreatorId(v);
            }}
          >
            <SelectTrigger id="events-creator" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Все работники</SelectItem>
              {(creatorsQuery.data ?? []).map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.full_name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="events-action">Действие</Label>
          <Select
            value={action}
            onValueChange={(v) => {
              setPage(1);
              setAction(v as ReportEventAction | 'all');
            }}
          >
            <SelectTrigger id="events-action" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ACTION_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {query.isLoading ? (
        <div className="flex justify-center py-10">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      ) : query.isError ? (
        <AppAlert type="error" message="Не удалось загрузить журнал" />
      ) : events.length === 0 ? (
        <Card className="p-6 text-center text-muted-foreground">Записей нет</Card>
      ) : (
        <Card className="p-4">
          <ul className="space-y-4">
            {events.map((e) => (
              <ReportEventItem
                key={e.id}
                event={e}
                extra={
                  <>
                    {' · Заключение '}
                    {e.action === 'deleted' ? (
                      <span>№ {e.reportNumber ?? '—'} (удалено)</span>
                    ) : (
                      <Link
                        to={`/report/${e.reportId}/view`}
                        className="text-primary underline-offset-4 hover:underline"
                      >
                        № {e.reportNumber ?? '—'}
                      </Link>
                    )}
                    {e.ownerName && ` · Работник: ${e.ownerName}`}
                  </>
                }
              />
            ))}
          </ul>
        </Card>
      )}

      {pagination && pagination.totalPages > 1 && (
        <div className="flex justify-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
          >
            ←
          </Button>
          <span className="px-4 py-2 text-sm text-muted-foreground">
            {page} из {pagination.totalPages}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= pagination.totalPages}
            onClick={() => setPage((p) => p + 1)}
          >
            →
          </Button>
        </div>
      )}
    </div>
  );
}
