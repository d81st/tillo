/** @jsxImportSource solid-js */
import { createMemo, createSignal, For, Show } from 'solid-js';
import { unwrap } from 'solid-js/store';
import { cn } from '@/lib/utils';
import { formatTime, formatUZS } from '../../shared/format';
import { useAuth } from '../../solid/shared/auth';
import { createLiveQuery, createNow } from '../../solid/shared/hooks';
import { useNavigate } from '../../solid/shared/router';
import { usePageRefresh } from '../../solid/shared/summary';
import { Icon } from '../../solid/shared/icons.solid';
import { Badge, Button, EmptyState, ErrorState, SkeletonGrid, Toolbar, sectionTitle, useAction, useConfirm } from '../../solid/shared/ui';
import type { CafeOrder, CafeTable, Reservation } from './cafe.types';
import { ReservationsSheet } from './components/Reservations.solid';
import OrderSheet from './components/OrderSheet.solid';
import * as cafeApi from './cafe.api';

interface Board {
  tables: CafeTable[];
  orders: CafeOrder[];
  servicePct: number;
  reservations?: Reservation[];
}

const minutesSince = (iso: string, now: number) => Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
const ago = (m: number) => (m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч ${m % 60} мин`);
/** Заказ из хранилища зала — отдельной копией: у окна заказа своё живое хранилище */
const copy = (o: CafeOrder): CafeOrder => structuredClone(unwrap(o));
const grid = 'grid grid-cols-[repeat(2,minmax(0,1fr))] gap-2.5 min-[600px]:grid-cols-[repeat(auto-fill,minmax(170px,1fr))]';

/**
 * Зал кафе (как cafe.page.tsx): столы — свободен / занят (сумма, сколько сидят, «готово» с кухни, «не отправлено»), заказы
 * с собой, брони столов. Нажатие на свободный стол открывает заказ, на занятый — его заказ.
 *
 * Живые данные (тема cafe): кухня отметила «готово», официант открыл стол или отправил блюда, гостя посчитали на другой
 * кассе — зал меняется сразу, без опроса раз в 5 секунд (опрос остался только запасным). Карточки столов не
 * пересоздаются при обновлении: фокус клавиатуры остаётся на столе. «Сидят N мин» идёт по часам на экране.
 */
export default function CafePage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const now = createNow(30000);
  const { run } = useAction();
  const confirm = useConfirm();
  const board = createLiveQuery({ fetch: () => cafeApi.loadBoard<Board>(), topics: ['cafe'], pollMs: 5000 });
  usePageRefresh(() => board.refresh());
  const [booking, setBooking] = createSignal(false);
  const [opened, setOpened] = createSignal<CafeOrder | null>(null);
  const waiter = () => can('orders.manage');
  const tables = () => board.data()?.tables ?? [];
  const orders = () => board.data()?.orders ?? [];
  const byTable = createMemo(() => new Map(orders().filter((o) => o.tableId).map((o) => [o.tableId!, o])));
  const takeaway = () => orders().filter((o) => !o.tableId);
  const zones = createMemo(() => [...new Set(tables().map((t) => t.zone))], undefined, { equals: (a, b) => a.join('\u0000') === b.join('\u0000') });
  const busy = () => tables().filter((t) => byTable().has(t.id)).length;
  const ready = () => orders().reduce((s, o) => s + o.readyCount, 0);
  const reservations = () => board.data()?.reservations ?? [];
  // Ближайшая ожидаемая бронь стола (опоздавшие — до часа)
  const nextRes = createMemo(() => {
    const m = new Map<number, Reservation>();
    for (const r of reservations()) if (r.tableId && !m.has(r.tableId)) m.set(r.tableId, r);
    return m;
  });
  const canBook = () => can('orders.manage') || can('orders.pay') || can('tables.manage');
  const openById = async (orderId: number) => {
    const o = await run(() => cafeApi.getOrder<CafeOrder>(orderId));
    if (o) setOpened(o);
    void board.refresh();
  };

  const openTable = async (t: CafeTable) => {
    const o = byTable().get(t.id);
    if (o) return setOpened(copy(o));
    if (!waiter()) return;
    // Скоро бронь: другие гости сядут только если успеют освободить стол
    const res = nextRes().get(t.id);
    if (res && new Date(res.startsAt).getTime() - now() < 45 * 60_000) {
      const ok = await confirm({
        title: `В ${formatTime(res.startsAt)} стол забронирован — ${res.customerName}`,
        message: 'Если это гости по брони — отметьте их в «Брони» → «Пришли». Посадить сюда других гостей?',
        confirmText: 'Посадить других',
      });
      if (!ok.ok) return;
    }
    const r = await run(() => cafeApi.createOrder<CafeOrder>({ tableId: t.id }));
    if (r) {
      setOpened(r);
      void board.refresh();
    }
  };
  const newTakeaway = async () => {
    const r = await run(() => cafeApi.createOrder<CafeOrder>({ tableId: null, label: `С собой ${takeaway().length + 1}` }));
    if (r) {
      setOpened(r);
      void board.refresh();
    }
  };

  const Card = (p: { t: CafeTable }) => {
    const t = p.t;
    const o = () => byTable().get(t.id);
    const res = () => nextRes().get(t.id);
    return (
      <button
        type="button"
        onClick={() => void openTable(t)}
        disabled={!o() && !waiter()}
        class={cn(
          'relative flex min-h-[112px] flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors',
          o() ? 'border-primary bg-[var(--accent-soft)]' : 'border-border bg-card hover:border-border-strong',
          o() && o()!.readyCount > 0 && 'border-money-in shadow-[0_0_0_3px_var(--in-soft)]',
        )}
      >
        <span class="flex w-full items-center justify-between gap-1">
          <b class="truncate font-heading text-[16px]">{t.name}</b>
          <span class="shrink-0 text-[12px] text-muted-foreground">{t.seats} мест</span>
        </span>
        <Show when={o()} fallback={<span class="mt-auto text-[13px] text-money-in">свободен</span>}>
          {(ord) => (
            <>
              <b class="font-mono text-[18px] tabular-nums">{formatUZS(ord().total)}</b>
              <span class="text-[12.5px] text-muted-foreground">
                {ago(minutesSince(ord().openedAt, now()))}
                {ord().waiterName ? ` · ${ord().waiterName}` : ''}
              </span>
              <span class="mt-auto flex flex-wrap gap-1">
                <Show when={ord().readyCount > 0}>
                  <Badge tone="success" icon="check">
                    готово {ord().readyCount}
                  </Badge>
                </Show>
                <Show when={ord().newCount > 0}>
                  <Badge tone="warning">не отправлено {ord().newCount}</Badge>
                </Show>
              </span>
            </>
          )}
        </Show>
        <Show when={res()}>
          {(r) => (
            <span class={cn('text-[12px]', o() && new Date(r().startsAt).getTime() - now() < 45 * 60_000 ? 'font-semibold text-money-debt' : 'text-muted-foreground')}>
              бронь {formatTime(r().startsAt)} · {r().customerName} · {r().guests} гост.
            </span>
          )}
        </Show>
      </button>
    );
  };

  return (
    <div class="flex flex-col gap-3">
      <Toolbar updatedAt={board.updatedAt()} onRefresh={() => board.refresh()}>
        <Show when={can('kitchen.view')}>
          <Button tone="secondary" size="sm" icon="timer" onClick={() => navigate('/kitchen')}>
            Кухня
          </Button>
        </Show>
        <Button tone="secondary" size="sm" icon="calendar" onClick={() => setBooking(true)}>
          Брони{reservations().length ? ` · ${reservations().length}` : ''}
        </Button>
        <Show when={waiter()}>
          <Button tone="primary" size="sm" icon="plus" onClick={() => void newTakeaway()}>
            С собой
          </Button>
        </Show>
      </Toolbar>
      <Show when={board.data() && tables().length > 0}>
        <div class="flex flex-wrap gap-2 text-[13px] text-muted-foreground">
          <span>
            занято{' '}
            <b class="text-foreground">
              {busy()}/{tables().length}
            </b>
          </span>
          <Show when={ready() > 0}>
            <span class="font-semibold text-money-in">готово к подаче: {ready()}</span>
          </Show>
          <Show when={takeaway().length > 0}>
            <span>с собой: {takeaway().length}</span>
          </Show>
        </div>
      </Show>
      <Show when={board.error()}>
        <ErrorState message={board.error()} onRetry={() => void board.refresh()} />
      </Show>
      <Show when={!(board.loading() && !board.data())} fallback={<SkeletonGrid count={6} class="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-2.5" />}>
        <Show
          when={tables().length > 0 || takeaway().length > 0}
          fallback={
            <EmptyState
              icon="grid"
              title="Столов пока нет"
              text={can('tables.manage') ? 'Добавьте столы зала — в Настройки → Столы.' : 'Попросите администратора добавить столы. Заказ с собой можно открыть уже сейчас.'}
              action={
                can('tables.manage') ? (
                  <Button tone="primary" icon="plus" onClick={() => navigate('/settings?tab=tables')}>
                    Добавить столы
                  </Button>
                ) : undefined
              }
            />
          }
        >
          <For each={zones()}>
            {(z) => (
              <section class="flex flex-col gap-2">
                <Show when={zones().length > 1}>
                  <div class={sectionTitle}>{z || 'Зал'}</div>
                </Show>
                <div class={grid}>
                  <For each={tables().filter((t) => t.zone === z)}>{(t) => <Card t={t} />}</For>
                </div>
              </section>
            )}
          </For>
          <Show when={takeaway().length > 0}>
            <section class="flex flex-col gap-2">
              <div class={sectionTitle}>
                <Icon name="box" size={20} /> С собой
              </div>
              <div class={grid}>
                <For each={takeaway()}>
                  {(o) => (
                    <button type="button" onClick={() => setOpened(copy(o))} class="flex min-h-[90px] flex-col items-start gap-1 rounded-lg border border-primary bg-[var(--accent-soft)] p-3 text-left">
                      <b class="truncate">{o.label || 'С собой'}</b>
                      <b class="font-mono tabular-nums">{formatUZS(o.total)}</b>
                      <span class="mt-auto flex flex-wrap gap-1">
                        <Show when={o.readyCount > 0}>
                          <Badge tone="success" icon="check">
                            готово {o.readyCount}
                          </Badge>
                        </Show>
                        <Show when={o.newCount > 0}>
                          <Badge tone="warning">не отправлено {o.newCount}</Badge>
                        </Show>
                      </span>
                    </button>
                  )}
                </For>
              </div>
            </section>
          </Show>
        </Show>
      </Show>

      <Show when={booking()}>
        <ReservationsSheet
          tables={tables()}
          canWrite={canBook()}
          onClose={() => {
            setBooking(false);
            void board.refresh();
          }}
          onArrived={(orderId) => {
            setBooking(false);
            void openById(orderId);
          }}
        />
      </Show>
      <Show when={opened()} keyed>
        {(o) => (
          <OrderSheet
            initial={o}
            tables={tables()}
            servicePct={board.data()?.servicePct ?? 0}
            onClose={() => {
              setOpened(null);
              void board.refresh();
            }}
            onChanged={() => void board.refresh()}
          />
        )}
      </Show>
    </div>
  );
}
