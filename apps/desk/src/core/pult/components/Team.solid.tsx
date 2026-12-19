/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatDateTime, formatTime } from '../../../shared/format';
import type { ActivityItem } from '../../../shared/screens';
import type { Summary } from '../../../shared/types';
import type { Announcement } from '../../settings/settings.types';
import { noteHead, noteMeta, noteText } from '@modules/shifts/shifts.classes';
import type { Handover } from '@modules/shifts/shifts.types';
import { Icon } from '../../../solid/shared/icons.solid';
import { SkeletonBar, Textarea } from '../../../solid/components/ui/parts.solid';
import { Button, Segmented, fieldMsg, iconBtn, useAction, useConfirm } from '../../../solid/shared/ui';
import { calm } from './parts.solid';
import * as pultApi from '../pult.api';

const DAYS: Array<{ value: '0' | '1' | '3' | '7'; label: string }> = [
  { value: '0', label: 'Всегда' },
  { value: '1', label: '1 день' },
  { value: '3', label: '3 дня' },
  { value: '7', label: 'Неделя' },
];

/**
 * Объявления владельца для сотрудников (как Announcements у React): видят все, добавляет и снимает тот, кто управляет
 * настройками. Текст — простой: без ссылок и разметки. Список живой: объявление с другого устройства появляется само.
 */
export function Announcements(props: { rows: Announcement[] | null; canManage: boolean }) {
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [adding, setAdding] = createSignal(false);
  const [text, setText] = createSignal('');
  const [days, setDays] = createSignal<(typeof DAYS)[number]['value']>('0');
  const [error, setError] = createSignal<string | null>(null);

  async function add() {
    const t = text().trim();
    if (!t) return setError('Напишите текст объявления');
    const r = await run(() => pultApi.createAnnouncement({ text: t, days: Number(days()) || null }), {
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
    }
  }
  async function remove(a: Announcement) {
    const c = await confirm({ title: 'Снять объявление?', message: 'Сотрудники больше не увидят его на пульте.', confirmText: 'Снять', danger: true });
    if (!c.ok) return;
    await run(() => pultApi.removeAnnouncement(a.id), { success: 'Объявление снято' });
  }

  return (
    <Show when={props.rows} fallback={<SkeletonBar style={{ height: '64px' }} />}>
      {(rows) => (
        <div class="flex flex-col items-stretch gap-2">
          <Show when={rows().length === 0 && !adding()}>
            <div class={calm}>{props.canManage ? 'Объявлений нет. Напишите сотрудникам, что важно знать.' : 'Объявлений нет.'}</div>
          </Show>
          <For each={rows()}>
            {(a) => (
              <div class="rounded-[var(--radius-sm)] border border-[color-mix(in_srgb,var(--accent)_30%,transparent)] bg-[var(--accent-soft)] px-3 pt-2.5 pb-1.5">
                <p class="m-0 whitespace-pre-wrap [overflow-wrap:anywhere] text-[14px] leading-[1.45]">{a.text}</p>
                <div class="flex items-center justify-between gap-2 text-[12px] text-muted-foreground">
                  <span>
                    {a.by ?? '—'} · {formatDateTime(a.createdAt)}
                    {a.expiresAt && ` · до ${formatDateTime(a.expiresAt)}`}
                  </span>
                  <Show when={props.canManage}>
                    <button type="button" data-slot="icon-button" class={cn(iconBtn, '-mr-2 size-9')} aria-label="Снять объявление" disabled={pending()} onClick={() => remove(a)}>
                      <Icon name="close" size={16} />
                    </button>
                  </Show>
                </div>
              </div>
            )}
          </For>
          <Show when={props.canManage}>
            <Show
              when={adding()}
              fallback={
                <Button tone="secondary" size="sm" icon="plus" class="self-start" onClick={() => setAdding(true)}>
                  Объявление
                </Button>
              }
            >
              <div class="flex flex-col gap-2">
                <Textarea
                  rows={3}
                  class="w-full resize-y"
                  value={text()}
                  maxLength={500}
                  ref={(el) => queueMicrotask(() => el.focus())}
                  aria-label="Текст объявления"
                  aria-invalid={!!error()}
                  placeholder="Например: с понедельника PS5 — 25 000 в час"
                  onInput={(e) => {
                    setText(e.currentTarget.value);
                    setError(null);
                  }}
                />
                <Show when={error()}>
                  <div class={fieldMsg}>{error()}</div>
                </Show>
                <Segmented block value={days()} onChange={setDays} options={DAYS} />
                <div class="flex justify-end gap-2">
                  <Button tone="ghost" size="sm" onClick={() => setAdding(false)} disabled={pending()}>
                    Отмена
                  </Button>
                  <Button tone="primary" size="sm" onClick={add} loading={pending()}>
                    Опубликовать
                  </Button>
                </div>
              </div>
            </Show>
          </Show>
        </div>
      )}
    </Show>
  );
}

/** Кто на смене и с какого часа, отметки чек-листа, записка прошлой смены и кто ещё работал сегодня */
export function ShiftTeam(props: { shift: Summary['shift']; handover: Handover | null; activity: ActivityItem[] | null }) {
  const others = () => [...new Set((props.activity ?? []).map((r) => r.by).filter((b): b is string => !!b && b !== props.shift?.openedBy))].slice(0, 4);
  return (
    <div class="flex flex-col gap-2.5">
      <Show when={props.shift} fallback={<div class={calm}>Смена не открыта.</div>}>
        {(sh) => (
          <div class="flex min-w-0 items-center gap-2.5">
            <span class="grid size-9 flex-none place-items-center rounded-full bg-[var(--in-soft)] font-extrabold text-money-in" aria-hidden="true">
              {(sh().openedBy ?? '?').slice(0, 1).toUpperCase()}
            </span>
            <span class="flex min-w-0 flex-1 flex-col text-[14px]">
              <b class="truncate">{sh().openedBy ?? '—'}</b>
              <span class="text-muted-foreground text-[12.5px]">на смене с {formatTime(sh().openedAt)}</span>
            </span>
            <Show when={sh().checklist.total > 0}>
              <span
                class={`inline-flex items-center gap-1 rounded-full px-2 py-[3px] text-[12.5px] font-bold tabular-nums ${
                  sh().checklist.done === sh().checklist.total ? 'bg-[var(--in-soft)] text-money-in' : 'bg-surface-2 text-muted-foreground'
                }`}
                title="Чек-лист открытия"
              >
                <Icon name="check" size={16} />
                {sh().checklist.done}/{sh().checklist.total}
              </span>
            </Show>
          </div>
        )}
      </Show>
      <Show when={others().length > 0}>
        <div class="text-muted-foreground text-[12.5px]">
          Ещё в работе: {others().join(', ')}
          {others().length === 4 ? '…' : ''}
        </div>
      </Show>
      <Show when={props.handover?.note}>
        {(n) => (
          <div class="rounded-[var(--radius-sm)] bg-[var(--debt-soft)] px-3 py-2.5">
            <div class={noteHead}>
              <Icon name="edit" size={16} />
              Записка прошлой смены
              <span class={noteMeta}>
                {n().by ? `${n().by} · ` : ''}
                {formatDateTime(n().closedAt)}
              </span>
            </div>
            <p class={noteText}>{n().text}</p>
          </div>
        )}
      </Show>
    </div>
  );
}
