/** @jsxImportSource solid-js */
import { createMemo, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatDuration, formatUZS } from '../../../shared/format';
import type { SalonService } from '../salon.types';

/**
 * Выбор услуг одним нажатием: плитки по категориям, выбранные подсвечены (как ServicePicker.tsx).
 * Повторное нажатие убирает услугу. Внизу — итог: сумма и сколько займёт.
 */
export default function ServicePicker(props: { services: SalonService[]; value: number[]; onChange: (ids: number[]) => void }) {
  const active = createMemo(() => props.services.filter((s) => s.isActive || props.value.includes(s.id)));
  const cats = createMemo(() => [...new Set(active().map((s) => s.category || ''))]);
  const chosen = () => active().filter((s) => props.value.includes(s.id));
  const total = () => chosen().reduce((sum, s) => sum + s.price, 0);
  const minutes = () => chosen().reduce((sum, s) => sum + s.durationMin, 0);
  return (
    <Show when={active().length > 0} fallback={<div class="text-[14px] text-muted-foreground">Услуг пока нет — добавьте их в «Настройки → Услуги».</div>}>
      <div class="flex flex-col gap-2">
        <For each={cats()}>
          {(c) => (
            <div class="flex flex-col gap-1.5">
              <Show when={cats().length > 1}>
                <div class="text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">{c || 'Без категории'}</div>
              </Show>
              <div class="grid grid-cols-2 gap-2 min-[560px]:grid-cols-3">
                <For each={active().filter((s) => (s.category || '') === c)}>
                  {(s) => {
                    const on = () => props.value.includes(s.id);
                    return (
                      <button
                        type="button"
                        aria-pressed={on()}
                        onClick={() => props.onChange(on() ? props.value.filter((x) => x !== s.id) : [...props.value, s.id])}
                        class={cn(
                          'flex min-h-[64px] min-w-0 flex-col gap-0.5 rounded-lg border border-border bg-card p-2.5 text-left [transition:border-color_0.15s,background-color_0.2s]',
                          on() && 'border-primary bg-[var(--accent-soft)]',
                        )}
                      >
                        <span class="leading-[1.25] font-semibold [overflow-wrap:anywhere]">{s.name}</span>
                        <span class="mt-auto flex items-baseline justify-between gap-1 text-[13px]">
                          <b class="font-mono tabular-nums">{formatUZS(s.price)}</b>
                          <span class="text-muted-foreground">{formatDuration(s.durationMin)}</span>
                        </span>
                      </button>
                    );
                  }}
                </For>
              </div>
            </div>
          )}
        </For>
        <Show when={chosen().length > 0}>
          <div class="text-[14px] text-muted-foreground">
            Выбрано: <b class="text-foreground">{formatUZS(total())}</b> · {formatDuration(minutes())}
          </div>
        </Show>
      </div>
    </Show>
  );
}
