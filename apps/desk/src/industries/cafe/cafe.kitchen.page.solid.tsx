/** @jsxImportSource solid-js */
import { createEffect, createMemo, For, on, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { beep } from '../../shared/beep';
import { useAuth } from '../../solid/shared/auth';
import { createLiveQuery, createNow } from '../../solid/shared/hooks';
import { Icon } from '../../solid/shared/icons.solid';
import { usePageRefresh } from '../../solid/shared/summary';
import { Button, EmptyState, ErrorState, Skeleton, Toolbar, useAction } from '../../solid/shared/ui';
import type { KitchenItem } from './cafe.types';
import * as cafeApi from './cafe.api';

const mins = (iso: string, now: number) => Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));

/**
 * Экран кухни (телефон или планшет на кухне): заказы по порядку отправки, у каждого блюда — «Готовлю» → «Готово».
 * Новые блюда — со звуком. Блюдо ждёт дольше 15 минут — карточка краснеет.
 * Живые данные (тема cafe): официант отправил заказ — блюдо на экране сразу, а не через 4 секунды, как раньше;
 * опрос раз в 4 с — только пока канал оборван. Блюда и заказы остаются теми же на экране — кнопка, на которую
 * повар нажимает, не пересоздаётся, когда приходит чужая перемена.
 */
export default function KitchenPage() {
  const { can } = useAuth();
  const now = createNow(15000);
  const { run, pending } = useAction();
  const q = createLiveQuery({ fetch: () => cafeApi.loadKitchen<KitchenItem[]>(), topics: ['cafe'], pollMs: 4000 });
  usePageRefresh(() => q.refresh());
  const cook = () => can('kitchen.view');
  const items = () => q.data() ?? [];

  // Звук, когда пришли новые блюда (не на первой загрузке). Следим за списком ждущих блюд, а не за q.data():
  // хранилище сливает новые данные в тот же массив, и ссылка на него не меняется
  const waiting = createMemo(() => (q.data() ? q.data()!.filter((i) => i.status === 'sent').map((i) => i.id) : null), null, {
    equals: (a, b) => a === b || (!!a && !!b && a.length === b.length && a.every((x, i) => x === b[i])),
  });
  let seen: Set<number> | null = null;
  createEffect(
    on(waiting, (list) => {
      if (!list) return;
      const ids = new Set(list);
      if (seen && [...ids].some((id) => !seen!.has(id))) {
        beep();
        navigator.vibrate?.([120, 80, 120]);
      }
      seen = new Set([...(seen ?? []), ...ids]);
    }),
  );

  // Группы по заказам — в порядке, как пришли на кухню. Список — номера заказов: карточка заказа живёт, пока заказ на кухне
  const groups = createMemo(() => {
    const map = new Map<number, { orderId: number; title: string; waiter: string | null; sentAt: string; items: KitchenItem[] }>();
    for (const i of items()) {
      let g = map.get(i.orderId);
      if (!g) map.set(i.orderId, (g = { orderId: i.orderId, title: i.tableName ?? (i.label || 'С собой'), waiter: i.waiterName, sentAt: i.sentAt, items: [] }));
      g.items.push(i);
    }
    return map;
  });
  const orderIds = createMemo(() => [...groups().keys()], undefined, { equals: (a, b) => a.length === b.length && a.every((x, i) => x === b[i]) });
  const todo = () => items().filter((i) => i.status !== 'ready').length;

  const set = async (i: KitchenItem, status: 'cooking' | 'ready') => {
    const r = await run(() => cafeApi.setItemStatus(i.id, { status }));
    if (r) void q.refresh();
  };

  return (
    <div class="flex flex-col gap-3">
      <Toolbar updatedAt={q.updatedAt()} onRefresh={q.refresh} />
      <div class="text-[14px] text-muted-foreground">
        <Show when={todo() > 0} fallback="Всё приготовлено">
          Готовить: <b class="text-foreground">{todo()}</b>
        </Show>
        <Show when={items().length - todo() > 0}>
          {' '}
          · ждут официанта: <b class="text-money-in">{items().length - todo()}</b>
        </Show>
      </div>
      <Show when={q.error()}>
        <ErrorState message={q.error()} onRetry={q.refresh} />
      </Show>
      <Show
        when={!(q.loading() && !q.data())}
        fallback={<Skeleton lines={5} />}
      >
        <Show when={orderIds().length > 0} fallback={<EmptyState icon="check" title="Заказов нет" text="Новые блюда появятся здесь со звуком, как только официант отправит заказ." />}>
          <div class="grid grid-cols-[minmax(0,1fr)] gap-3 min-[700px]:grid-cols-[repeat(auto-fill,minmax(300px,1fr))]">
            <For each={orderIds()}>
              {(id) => {
                const g = () => groups().get(id)!;
                const wait = () => mins(g().sentAt, now());
                const late = () => wait() >= 15 && g().items.some((i) => i.status !== 'ready');
                return (
                  <Show when={groups().get(id)}>
                    <section class={cn('flex flex-col gap-2 rounded-lg border bg-card p-3', late() ? 'border-money-out' : 'border-border')}>
                      <div class="flex items-center justify-between gap-2">
                        <b class="truncate font-heading text-[18px]">{g().title}</b>
                        <span class={cn('shrink-0 font-mono text-[14px] font-bold tabular-nums', late() ? 'text-money-out' : 'text-muted-foreground')}>
                          <Icon name="clock" size={16} class="mr-1 inline" />
                          {wait()} мин
                        </span>
                      </div>
                      <Show when={g().waiter}>
                        <div class="-mt-1.5 text-[12.5px] text-muted-foreground">официант: {g().waiter}</div>
                      </Show>
                      <For each={g().items}>
                        {(i) => (
                          <div class={cn('flex min-h-[56px] items-center gap-2 rounded-md border px-2.5 py-1.5', i.status === 'ready' ? 'border-money-in bg-[var(--in-soft)]' : i.status === 'cooking' ? 'border-primary' : 'border-border')}>
                            <div class="min-w-0 flex-1">
                              <div class="text-[16px] font-bold">
                                <Show when={i.qty > 1}>
                                  <span class="mr-1 text-primary">{i.qty}×</span>
                                </Show>
                                {i.name}
                              </div>
                              <Show when={i.options.length > 0}>
                                <div class="text-[14px] font-semibold text-primary">{i.options.join(', ')}</div>
                              </Show>
                              <Show when={i.note}>
                                <div class="text-[13px] font-semibold text-money-debt">{i.note}</div>
                              </Show>
                            </div>
                            <Show when={cook() && i.status === 'sent'}>
                              <Button tone="secondary" size="sm" onClick={() => void set(i, 'cooking')} disabled={pending()}>
                                Готовлю
                              </Button>
                            </Show>
                            <Show when={cook() && (i.status === 'sent' || i.status === 'cooking')}>
                              <Button tone="success" size="sm" icon="check" onClick={() => void set(i, 'ready')} disabled={pending()}>
                                Готово
                              </Button>
                            </Show>
                            <Show when={i.status === 'ready'}>
                              <span class="shrink-0 text-[13px] font-semibold text-money-in">ждёт официанта</span>
                            </Show>
                          </div>
                        )}
                      </For>
                    </section>
                  </Show>
                );
              }}
            </For>
          </div>
        </Show>
      </Show>
    </div>
  );
}
