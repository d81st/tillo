import { createEffect, createSignal, For, onCleanup, Show } from 'solid-js';
import { get } from '../../shared/api';
import { sum } from '../../shared/format';
import type { GuestView } from '../../shared/types';
import { Field, Input } from '../../shared/ui';

/**
 * Кто садится за компьютер: гость с аккаунтом (тогда можно платить с баланса) или разовый гость —
 * просто имя, чтобы найти его на карте зала. Кассир печатает имя, логин или телефон; подходящие аккаунты
 * появляются под полем.
 */
export function GuestPicker(props: { name: string; onName: (v: string) => void; guest: GuestView | null; onGuest: (g: GuestView | null) => void }) {
  const [found, setFound] = createSignal<GuestView[]>([]);

  createEffect(() => {
    const q = props.name.trim();
    if (props.guest || q.length < 2) return setFound([]);
    let live = true;
    const t = setTimeout(() => {
      get<{ guests: GuestView[] }>(`/guests?q=${encodeURIComponent(q)}`)
        .then((r) => live && setFound(r.guests.filter((g) => g.active).slice(0, 5)))
        .catch(() => {});
    }, 200);
    onCleanup(() => {
      live = false;
      clearTimeout(t);
    });
  });

  return (
    <Show
      when={props.guest}
      fallback={
        <div>
          <Field label="Гость" hint={found().length ? undefined : 'Необязательно. Имя, логин или телефон — найдётся гость с балансом'}>
            <Input value={props.name} onValue={props.onName} placeholder="Имя или ник" maxLength={80} autocomplete="off" />
          </Field>
          <Show when={found().length > 0}>
            <ul class="mt-1.5 overflow-hidden rounded-[10px] border border-border">
              <For each={found()}>
                {(g) => (
                  <li class="border-b border-border last:border-b-0">
                    <button
                      type="button"
                      disabled={!!g.pcName}
                      onClick={() => {
                        props.onGuest(g);
                        setFound([]);
                      }}
                      class="flex w-full items-center justify-between gap-3 bg-surface-2 px-3 py-2 text-left hover:bg-surface-3 disabled:opacity-50"
                    >
                      <span class="min-w-0">
                        <span class="block truncate text-sm font-semibold">{g.name}</span>
                        <span class="block text-[12px] text-muted">{g.pcName ? `уже играет за ${g.pcName}` : [g.login, g.phone].filter(Boolean).join(' · ') || 'аккаунт'}</span>
                      </span>
                      <span class="num shrink-0 text-sm font-bold">{sum(g.balance)}</span>
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </div>
      }
    >
      {(guest) => (
        <div>
          <div class="mb-1.5 text-[13px] font-medium text-muted">Гость</div>
          <div class="flex items-center justify-between gap-3 rounded-[10px] border border-accent/40 bg-accent-soft px-3 py-2">
            <div class="min-w-0">
              <div class="truncate text-sm font-bold">{guest().name}</div>
              <div class="text-[12px] text-muted">
                аккаунт{guest().login ? ` · ${guest().login}` : ''} · на балансе <span class="num text-foreground">{sum(guest().balance)}</span>
                {guest().bonus > 0 && ` (бонус ${sum(guest().bonus)})`}
              </div>
            </div>
            <button type="button" onClick={() => props.onGuest(null)} class="shrink-0 rounded-[8px] px-2 py-1 text-[13px] font-semibold text-muted hover:bg-surface-3 hover:text-foreground">
              Убрать
            </button>
          </div>
        </div>
      )}
    </Show>
  );
}
