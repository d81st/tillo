/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatDateTime } from '@/shared/format';
import { rpc } from '@/shared/rpc';
import { Icon } from '@/solid/shared/icons.solid';
import { SkeletonBar, Textarea } from '@/solid/components/ui/parts.solid';
import { Button, Segmented, fieldMsg, iconBtn, useAction, useConfirm } from '@/solid/shared/ui';
import type { Announcement } from '../pult.types';
import { calm } from './parts.solid';

const DAYS: Array<{ value: '0' | '1' | '3' | '7'; label: string }> = [
  { value: '0', label: 'Всегда' },
  { value: '1', label: '1 день' },
  { value: '3', label: '3 дня' },
  { value: '7', label: 'Неделя' },
];

/**
 * Объявления владельца для сотрудников: видят все, добавляет и снимает тот, кто управляет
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
    const r = await run(() => rpc.pult.announcements.create({ text: t, days: Number(days()) || null }), {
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
    await run(() => rpc.pult.announcements.remove({ id: a.id }), { success: 'Объявление снято' });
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
