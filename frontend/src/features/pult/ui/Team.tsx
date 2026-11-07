import { useState } from 'react';
import { api } from '../../../shared/api';
import { formatDateTime, formatTime } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import { Button, Segmented, fieldMsg, iconBtn, useAction, useConfirm } from '../../../shared/ui/index';
import type { Announcement, Handover, Summary } from '../../../shared/types';
import type { ActivityRow } from './panels';
import { calm } from './parts';
import { noteHead, noteMeta, noteText } from '../../shift/ui/ShiftHandover';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';

const DAYS: Array<{ value: '0' | '1' | '3' | '7'; label: string }> = [
  { value: '0', label: 'Всегда' },
  { value: '1', label: '1 день' },
  { value: '3', label: '3 дня' },
  { value: '7', label: 'Неделя' },
];

/**
 * Объявления владельца для сотрудников: видят все, добавляет и снимает тот, кто управляет настройками.
 * Текст — простой: без ссылок и разметки.
 */
export function Announcements({ rows, canManage, reload }: { rows: Announcement[] | null; canManage: boolean; reload: () => void }) {
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const [days, setDays] = useState<(typeof DAYS)[number]['value']>('0');
  const [error, setError] = useState<string | null>(null);

  async function add() {
    const t = text.trim();
    if (!t) return setError('Напишите текст объявления');
    const r = await run(() => api('/api/announcements', { method: 'POST', body: { text: t, days: Number(days) || null } }), {
      success: 'Объявление опубликовано',
      onError: (e) => {
        setError(e instanceof Error ? e.message : 'Ошибка');
        return true;
      },
    });
    if (r) {
      setText('');
      setDays('0');
      setAdding(false);
      setError(null);
      reload();
    }
  }
  async function remove(a: Announcement) {
    const c = await confirm({ title: 'Снять объявление?', message: 'Сотрудники больше не увидят его на пульте.', confirmText: 'Снять', danger: true });
    if (!c.ok) return;
    const r = await run(() => api(`/api/announcements/${a.id}`, { method: 'DELETE' }), { success: 'Объявление снято' });
    if (r) reload();
  }

  if (!rows) return <Skeleton style={{ height: 64 }} />;
  return (
    <div className="flex flex-col items-stretch gap-2">
      {rows.length === 0 && !adding && <div className={calm}>{canManage ? 'Объявлений нет. Напишите сотрудникам, что важно знать.' : 'Объявлений нет.'}</div>}
      {rows.map((a) => (
        <div key={a.id} className="rounded-[var(--radius-sm)] border border-[color-mix(in_srgb,var(--accent)_30%,transparent)] bg-[var(--accent-soft)] px-3 pt-2.5 pb-1.5">
          <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere] text-[14px] leading-[1.45]">{a.text}</p>
          <div className="flex items-center justify-between gap-2 text-[12px] text-muted-foreground">
            <span>
              {a.by ?? '—'} · {formatDateTime(a.createdAt)}
              {a.expiresAt && ` · до ${formatDateTime(a.expiresAt)}`}
            </span>
            {canManage && (
              <button type="button" data-slot="icon-button" className={cn(iconBtn, '-mr-2 size-9')} aria-label="Снять объявление" disabled={pending} onClick={() => remove(a)}>
                <Icon name="close" size={16} />
              </button>
            )}
          </div>
        </div>
      ))}
      {canManage &&
        (adding ? (
          <div className="flex flex-col gap-2">
            <Textarea
              rows={3}
              className="w-full resize-y"
              value={text}
              maxLength={500}
              autoFocus
              aria-label="Текст объявления"
              aria-invalid={!!error}
              placeholder="Например: с понедельника PS5 — 25 000 в час"
              onChange={(e) => {
                setText(e.target.value);
                setError(null);
              }}
            />
            {error && <div className={fieldMsg}>{error}</div>}
            <Segmented block value={days} onChange={setDays} options={DAYS} />
            <div className="flex justify-end gap-2">
              <Button tone="ghost" size="sm" onClick={() => setAdding(false)} disabled={pending}>
                Отмена
              </Button>
              <Button tone="primary" size="sm" onClick={add} loading={pending}>
                Опубликовать
              </Button>
            </div>
          </div>
        ) : (
          <Button tone="secondary" size="sm" icon="plus" className="self-start" onClick={() => setAdding(true)}>
            Объявление
          </Button>
        ))}
    </div>
  );
}

/** Кто на смене и с какого часа, отметки чек-листа, записка прошлой смены и кто ещё работал сегодня */
export function ShiftTeam({ shift, handover, activity }: { shift: Summary['shift']; handover: Handover | null; activity: ActivityRow[] | null }) {
  const others = [...new Set((activity ?? []).map((r) => r.by).filter((b): b is string => !!b && b !== shift?.openedBy))].slice(0, 4);
  return (
    <div className="flex flex-col gap-2.5">
      {shift ? (
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-9 flex-none place-items-center rounded-full bg-[var(--in-soft)] font-extrabold text-money-in" aria-hidden>
            {(shift.openedBy ?? '?').slice(0, 1).toUpperCase()}
          </span>
          <span className="flex min-w-0 flex-1 flex-col text-[14px]">
            <b className="truncate">{shift.openedBy ?? '—'}</b>
            <span className="text-muted-foreground text-[12.5px]">на смене с {formatTime(shift.openedAt)}</span>
          </span>
          {shift.checklist.total > 0 && (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-[3px] text-[12.5px] font-bold tabular-nums ${
                shift.checklist.done === shift.checklist.total ? 'bg-[var(--in-soft)] text-money-in' : 'bg-surface-2 text-muted-foreground'
              }`}
              title="Чек-лист открытия"
            >
              <Icon name="check" size={16} />
              {shift.checklist.done}/{shift.checklist.total}
            </span>
          )}
        </div>
      ) : (
        <div className={calm}>Смена не открыта.</div>
      )}
      {others.length > 0 && (
        <div className="text-muted-foreground text-[12.5px]">
          Ещё в работе: {others.join(', ')}
          {others.length === 4 ? '…' : ''}
        </div>
      )}
      {handover?.note && (
        <div className="rounded-[var(--radius-sm)] bg-[var(--debt-soft)] px-3 py-2.5">
          <div className={noteHead}>
            <Icon name="edit" size={16} />
            Записка прошлой смены
            <span className={noteMeta}>
              {handover.note.by ? `${handover.note.by} · ` : ''}
              {formatDateTime(handover.note.closedAt)}
            </span>
          </div>
          <p className={noteText}>{handover.note.text}</p>
        </div>
      )}
    </div>
  );
}
