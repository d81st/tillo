import { createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { plural } from '@/shared/format';
import { rpc } from '@/shared/rpc';
import { useAuth } from '@/solid/shared/auth';
import { createLiveQuery } from '@/solid/shared/hooks';
import { Icon } from '@/solid/shared/icons.solid';
import { useNavigate } from '@/solid/shared/router';
import { Button } from '@/solid/shared/ui';
import { Panel } from './parts.solid';

/**
 * «С чего начать» — вместо пустого пульта у нового бизнеса (учебник, глава 64): шаги до первой оплаты. Готовность видна по данным
 * бизнеса, поэтому шаг отмечается сам, даже если его сделали в другом месте. Всё готово или нажали «Скрыть» — блока нет.
 */
const KEY = 'tillo.start.hidden';
const hiddenIn = (): number[] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : [];
  } catch {
    return [];
  }
};

export function StartPanel() {
  const { user, can } = useAuth();
  const navigate = useNavigate();
  const id = () => user()?.businessId ?? 0;
  const [hidden, setHidden] = createSignal(hiddenIn());
  const on = () => can('settings.manage') && !hidden().includes(id());
  const q = createLiveQuery({
    source: on,
    fetch: (go) => (go ? rpc.start.steps() : Promise.resolve([])),
    topics: ['settings', 'users', 'products', 'salon', 'cafe', 'hotel', 'school', 'pc-apps', 'pc-hall', 'payments', 'sales', 'sessions', 'shop'],
    pollMs: 120_000,
    key: 'key',
  });
  const steps = () => q.data() ?? [];
  const left = () => steps().filter((s) => !s.done).length;
  const next = () => steps().find((s) => !s.done)?.key;
  const hide = () => {
    setHidden([...hidden(), id()]);
    try {
      localStorage.setItem(KEY, JSON.stringify(hidden()));
    } catch {
      /* без хранилища блок скрыт до перезагрузки */
    }
  };
  return (
    <Show when={on() && left() > 0}>
      <Panel
        title="С чего начать"
        icon="check"
        i={0}
        actions={
          <Button tone="ghost" size="sm" onClick={hide}>
            Скрыть
          </Button>
        }
      >
        <div class="text-[14px] text-muted-foreground">
          До первой оплаты — {left()} {plural(left(), 'шаг', 'шага', 'шагов')}. Отмечаются сами, как только сделаете.
        </div>
        <ol class="m-0 flex list-none flex-col gap-2 p-0">
          <For each={steps()}>
            {(s, i) => (
              <li class={cn('flex items-start gap-3 rounded-md border border-border bg-surface-2 p-3', next() === s.key && 'border-primary')}>
                <span class={cn('mt-px grid size-6 flex-none place-items-center rounded-full text-[13px] font-bold', s.done ? 'bg-money-in text-background' : 'bg-surface-3 text-foreground')}>
                  <Show when={s.done} fallback={i() + 1}>
                    <Icon name="check" size={16} />
                  </Show>
                </span>
                <div class="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2.5">
                  <div class="min-w-[220px] flex-1">
                    <b class={cn('text-[15px]', s.done && 'font-medium text-muted-foreground')}>{s.title}</b>
                    <Show when={!s.done}>
                      <div class="mt-0.5 text-[13.5px] text-muted-foreground">{s.hint}</div>
                    </Show>
                  </div>
                  <Show when={!s.done && s.to}>
                    <Button tone={next() === s.key ? 'primary' : undefined} size="sm" onClick={() => navigate(s.to!)}>
                      {s.action}
                    </Button>
                    <Show when={s.alt}>
                      {(a) => (
                        <Button tone="ghost" size="sm" onClick={() => navigate(a().to)}>
                          {a().action}
                        </Button>
                      )}
                    </Show>
                  </Show>
                </div>
              </li>
            )}
          </For>
        </ol>
      </Panel>
    </Show>
  );
}
