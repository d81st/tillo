import { createEffect, createSignal, For, on, Show } from 'solid-js';
import { get } from '../../shared/api';
import { clock, dayClock } from '../../shared/format';
import type { LinkHistory } from '../../shared/types';
import { Card, Chip, cn, Empty, useToast } from '../../shared/ui';
import { describeBreak, downTime, times } from './links';

const TONE = { out: 'text-out', warn: 'text-warn', muted: 'text-muted' };
const PERIODS = [[1, 'Сутки'], [7, 'Неделя'], [30, 'Месяц']] as const;

/** История связи: у каких компьютеров она рвётся чаще и что происходило в зале */
export function LinksTab() {
  const toast = useToast();
  const [days, setDays] = createSignal(7);
  const [data, setData] = createSignal<LinkHistory | null>(null);

  createEffect(on(days, (d) => void get<LinkHistory>(`/links?days=${d}`).then(setData).catch(toast.error)));

  return (
    <div class="space-y-4">
      <div class="flex gap-2">
        <For each={PERIODS}>
          {([d, label]) => (
            <Chip active={days() === d} onClick={() => setDays(d)}>
              {label}
            </Chip>
          )}
        </For>
      </div>
      <Show when={data()} fallback={<div class="p-6 text-sm text-muted">Загрузка…</div>}>
        {(h) => (
          <div class="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <Card title="Где рвётся чаще" class="self-start">
              <Show when={h().worst.length > 0} fallback={<Empty title="Обрывов не было" text="Компьютеры за это время связь не теряли." />}>
                <ul class="divide-y divide-border">
                  <For each={h().worst}>
                    {(w) => (
                      <li class="flex items-baseline justify-between gap-3 px-4 py-2.5 text-sm">
                        <span class="min-w-0 truncate font-bold">{w.pc}</span>
                        <span class="shrink-0 text-right">
                          <span class={cn('font-semibold', w.drops >= 3 && 'text-warn')}>{times(w.drops)}</span>
                          <span class="block text-[12px] text-muted">
                            без связи {downTime(w.downMs)}
                            {w.withGuest > 0 && ` · при госте ${w.withGuest}`}
                          </span>
                        </span>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
              <Show when={h().worst.some((w) => w.drops >= 3)}>
                <p class="border-t border-border px-4 py-3 text-[13px] text-muted">Рвётся у одного компьютера — поменяйте кабель, потом порт коммутатора.</p>
              </Show>
              <Show when={h().together > 0}>
                <p class="border-t border-border px-4 py-3 text-[13px] text-muted">Общих обрывов: {h().together}. Они в счёт компьютеров не входят — дело в коммутаторе, роутере или питании.</p>
              </Show>
            </Card>
            <Card title="Что происходило">
              <Show when={h().items.length > 0} fallback={<Empty title="Записей нет" text="Здесь появится, когда компьютер пропал и когда вернулся." />}>
                <ul class="divide-y divide-border">
                  <For each={h().items}>
                    {(b) => {
                      const d = describeBreak(b);
                      return (
                        <li class="flex items-baseline gap-3 px-4 py-2.5 text-sm">
                          <span class="num w-24 shrink-0 text-[12px] text-muted">{dayClock(b.from)}</span>
                          <span class="min-w-0 flex-1">
                            <span class={cn(d.tone === 'muted' && 'text-muted')}>{d.title}</span>
                            <Show when={d.hint}>
                              <span class="block text-[12px] text-muted">{d.hint}</span>
                            </Show>
                          </span>
                          <span class="shrink-0 text-right">
                            <span class={cn('num text-[13px] font-semibold', TONE[d.tone])}>{downTime((b.to ?? Date.now()) - b.from)}</span>
                            <span class="block text-[12px] text-muted">{b.to === null ? 'не вернулся' : `до ${clock(b.to)}`}</span>
                          </span>
                        </li>
                      );
                    }}
                  </For>
                </ul>
              </Show>
            </Card>
          </div>
        )}
      </Show>
    </div>
  );
}
