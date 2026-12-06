import { ArrowRightLeft, Download, FilePlus, Pencil, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatDateTime } from '@/shared/lib/formatters';
import type { ReportEvent } from '../types';

const ICONS = {
  created: FilePlus,
  edited: Pencil,
  downloaded: Download,
  transferred: ArrowRightLeft,
  deleted: Trash2,
} as const;

const text = (v: unknown) => (typeof v === 'string' ? v : '');
const time = (iso: string) =>
  new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

/** Что сделали — одной строкой для журнала. */
export function describeEvent(e: ReportEvent): string {
  const d = e.details ?? {};
  switch (e.action) {
    case 'created':
      return 'Создал(а) заключение';
    case 'edited': {
      const n = typeof d.count === 'number' ? d.count : 1;
      return n > 1
        ? `Изменял(а) данные: ${n} сохранений с ${time(e.createdAt)} по ${time(e.updatedAt)}`
        : 'Изменил(а) данные';
    }
    case 'downloaded': {
      const n =
        typeof d.count === 'number' && d.count > 1
          ? ` — ${d.count} раз с ${time(e.createdAt)}`
          : '';
      return d.issued === false
        ? `Скачал(а) документ для проверки (администратор, не выдача)${n}`
        : `Скачал(а) документ (выдан клиенту)${n}`;
    }
    case 'transferred':
      return `Передал(а) заключение: ${text(d.from_name) || '—'} → ${text(d.to_name) || '—'}`;
    case 'deleted':
      return d.issued === true
        ? `Удалил(а) скачанное заключение. Причина: ${text(d.reason) || '—'}`
        : 'Удалил(а) заключение (не скачивалось)';
    default:
      return e.action;
  }
}

/** Время записи: у «изменил» и «скачал» — последнего действия в записи. */
export const eventTime = (e: ReportEvent) =>
  e.action === 'edited' || e.action === 'downloaded' ? e.updatedAt : e.createdAt;

/** Строка журнала: значок, кто, что и когда. */
export function ReportEventItem({ event, extra }: { event: ReportEvent; extra?: ReactNode }) {
  const Icon = ICONS[event.action] ?? Pencil;
  return (
    <li className="flex items-start gap-3 text-sm">
      <Icon
        className={`mt-0.5 size-4 shrink-0 ${event.action === 'deleted' ? 'text-destructive' : 'text-muted-foreground'}`}
      />
      <div className="min-w-0">
        <p className="text-foreground">
          <span className="font-medium">{event.actorName ?? '—'}</span>
          {event.actorRole === 'admin' && <span className="text-muted-foreground"> (админ)</span>}
          {' — '}
          {describeEvent(event)}
        </p>
        <p className="text-xs text-muted-foreground">
          {formatDateTime(eventTime(event))}
          {extra}
        </p>
      </div>
    </li>
  );
}

/** Журнал одного заключения (страница просмотра). */
export function ReportEventList({ events }: { events: ReportEvent[] }) {
  if (events.length === 0) {
    return <p className="text-sm text-muted-foreground">Записей пока нет.</p>;
  }
  return (
    <ul className="space-y-3">
      {events.map((e) => (
        <ReportEventItem key={e.id} event={e} />
      ))}
    </ul>
  );
}
