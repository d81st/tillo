import { useState } from 'react';
import { api } from '../../shared/api';
import { formatDateTime, formatTime } from '../../shared/format';
import { Icon } from '../../shared/icons';
import { Button, Segmented, useAction, useConfirm } from '../../shared/ui';
import type { Announcement, Handover, Summary } from '../../shared/types';
import type { ActivityRow } from './panels';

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

  if (!rows) return <div className="skeleton" style={{ height: 64 }} />;
  return (
    <div className="ann">
      {rows.length === 0 && !adding && <div className="dash-calm">{canManage ? 'Объявлений нет. Напишите сотрудникам, что важно знать.' : 'Объявлений нет.'}</div>}
      {rows.map((a) => (
        <div key={a.id} className="ann-item">
          <p className="ann-text">{a.text}</p>
          <div className="ann-meta">
            <span>
              {a.by ?? '—'} · {formatDateTime(a.createdAt)}
              {a.expiresAt && ` · до ${formatDateTime(a.expiresAt)}`}
            </span>
            {canManage && (
              <button type="button" className="icon-btn" aria-label="Снять объявление" disabled={pending} onClick={() => remove(a)}>
                <Icon name="close" size={16} />
              </button>
            )}
          </div>
        </div>
      ))}
      {canManage &&
        (adding ? (
          <div className="ann-form">
            <textarea
              rows={3}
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
            {error && <div className="field-error">{error}</div>}
            <Segmented block value={days} onChange={setDays} options={DAYS} />
            <div className="ann-actions">
              <Button tone="ghost" size="sm" onClick={() => setAdding(false)} disabled={pending}>
                Отмена
              </Button>
              <Button tone="primary" size="sm" onClick={add} loading={pending}>
                Опубликовать
              </Button>
            </div>
          </div>
        ) : (
          <Button tone="secondary" size="sm" icon="plus" onClick={() => setAdding(true)}>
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
    <div className="team">
      {shift ? (
        <div className="team-who">
          <span className="team-avatar" aria-hidden>
            {(shift.openedBy ?? '?').slice(0, 1).toUpperCase()}
          </span>
          <span className="team-who-text">
            <b>{shift.openedBy ?? '—'}</b>
            <span className="muted">на смене с {formatTime(shift.openedAt)}</span>
          </span>
          {shift.checklist.total > 0 && (
            <span className={`team-check ${shift.checklist.done === shift.checklist.total ? 'is-done' : ''}`} title="Чек-лист открытия">
              <Icon name="check" size={16} />
              {shift.checklist.done}/{shift.checklist.total}
            </span>
          )}
        </div>
      ) : (
        <div className="dash-calm">Смена не открыта.</div>
      )}
      {others.length > 0 && (
        <div className="team-others muted">
          Ещё в работе: {others.join(', ')}
          {others.length === 4 ? '…' : ''}
        </div>
      )}
      {handover?.note && (
        <div className="team-note">
          <div className="team-note-head">
            <Icon name="edit" size={16} />
            Записка прошлой смены
            <span className="faint">
              {handover.note.by ? `${handover.note.by} · ` : ''}
              {formatDateTime(handover.note.closedAt)}
            </span>
          </div>
          <p>{handover.note.text}</p>
        </div>
      )}
    </div>
  );
}
