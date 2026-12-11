import { For, Show } from 'solid-js';
import { clock, duration, sum } from '../../shared/format';
import type { SessionView } from '../../shared/types';

/** Завершённые сессии списком: компьютер, гость, время, возврат и итог */
export function SessionList(props: { sessions: SessionView[] }) {
  return (
    <ul class="divide-y divide-border">
      <For each={props.sessions}>
        {(s) => (
          <li class="flex items-center justify-between gap-3 px-4 py-2.5">
            <div class="min-w-0">
              <div class="truncate text-sm font-bold">
                {s.pcName}
                <Show when={s.guestName}>
                  <span class="ml-2 font-medium text-muted">{s.guestName}</span>
                </Show>
              </div>
              <div class="text-[12px] text-muted">
                {clock(s.startedAt)}–{s.endedAt ? clock(s.endedAt) : '…'} · {duration(s.playedMinutes)}
                <Show when={s.refund > 0}>
                  <span class="text-out"> · возврат {sum(s.refund)}</span>
                </Show>
              </div>
            </div>
            <div class="shrink-0 text-right">
              <div class="num text-sm font-bold">{sum(s.charge ?? 0)}</div>
              <Show when={s.card > 0}>
                <div class="text-[12px] text-card">{s.cash > 0 ? 'нал + карта' : 'карта'}</div>
              </Show>
            </div>
          </li>
        )}
      </For>
    </ul>
  );
}
