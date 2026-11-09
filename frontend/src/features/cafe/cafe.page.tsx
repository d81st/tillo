import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../shared/auth';
import { useNow, usePolling } from '../../shared/hooks';
import { formatTime, formatUZS } from '../../shared/format';
import { Icon } from '../../shared/icons';
import { usePageRefresh } from '../../shared/summary';
import { Badge, Button, EmptyState, ErrorState, SkeletonGrid, Toolbar, sectionTitle, useAction, useConfirm } from '../../shared/ui';
import type { CafeOrder, CafeTable, Reservation } from './cafe.types';
import { ReservationsSheet } from './components/Reservations';
import OrderSheet from './components/OrderSheet';
import { cn } from '@/lib/utils';
import * as cafeApi from './cafe.api';

const minutesSince = (iso: string, now: number) => Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
const ago = (m: number) => (m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч ${m % 60} мин`);

/**
 * Зал кафе: столы — свободен / занят (сумма, сколько сидят, «готово» с кухни, «не отправлено»),
 * заказы с собой. Нажатие на свободный стол открывает заказ, на занятый — его заказ.
 */
export default function CafePage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const now = useNow(30000);
  const { run } = useAction();
  const board = usePolling(() => cafeApi.loadBoard<{ tables: CafeTable[]; orders: CafeOrder[]; servicePct: number; reservations?: Reservation[] }>(), 5000);
  const confirm = useConfirm();
  const [booking, setBooking] = useState(false);
  usePageRefresh(board.refresh);
  const [opened, setOpened] = useState<CafeOrder | null>(null);
  const waiter = can('orders.manage');
  const tables = board.data?.tables ?? [];
  const orders = board.data?.orders ?? [];
  const byTable = new Map(orders.filter((o) => o.tableId).map((o) => [o.tableId!, o]));
  const takeaway = orders.filter((o) => !o.tableId);
  const zones = [...new Set(tables.map((t) => t.zone))];
  const busy = tables.filter((t) => byTable.has(t.id)).length;
  const ready = orders.reduce((s, o) => s + o.readyCount, 0);
  const reservations = board.data?.reservations ?? [];
  // Ближайшая ожидаемая бронь стола (опоздавшие — до часа)
  const nextRes = new Map<number, Reservation>();
  for (const r of reservations) if (r.tableId && !nextRes.has(r.tableId)) nextRes.set(r.tableId, r);
  const canBook = can('orders.manage') || can('orders.pay') || can('tables.manage');
  const openById = async (orderId: number) => {
    const o = await run(() => cafeApi.getOrder<CafeOrder>(orderId));
    if (o) setOpened(o);
    board.refresh();
  };

  const openTable = async (t: CafeTable) => {
    const o = byTable.get(t.id);
    if (o) return setOpened(o);
    if (!waiter) return;
    // Скоро бронь: другие гости сядут только если успеют освободить стол
    const res = nextRes.get(t.id);
    if (res && new Date(res.startsAt).getTime() - now < 45 * 60_000) {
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
      board.refresh();
    }
  };
  const newTakeaway = async () => {
    const r = await run(() => cafeApi.createOrder<CafeOrder>({ tableId: null, label: `С собой ${takeaway.length + 1}` }));
    if (r) {
      setOpened(r);
      board.refresh();
    }
  };

  const card = (t: CafeTable) => {
    const o = byTable.get(t.id);
    const m = o ? minutesSince(o.openedAt, now) : 0;
    return (
      <button
        key={t.id}
        type="button"
        onClick={() => openTable(t)}
        disabled={!o && !waiter}
        className={cn(
          'relative flex min-h-[112px] flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors',
          o ? 'border-primary bg-[var(--accent-soft)]' : 'border-border bg-card hover:border-border-strong',
          o && o.readyCount > 0 && 'border-money-in shadow-[0_0_0_3px_var(--in-soft)]',
        )}
      >
        <span className="flex w-full items-center justify-between gap-1">
          <b className="truncate font-heading text-[16px]">{t.name}</b>
          <span className="shrink-0 text-[12px] text-muted-foreground">{t.seats} мест</span>
        </span>
        {o ? (
          <>
            <b className="font-mono text-[18px] tabular-nums">{formatUZS(o.total)}</b>
            <span className="text-[12.5px] text-muted-foreground">
              {ago(m)}
              {o.waiterName ? ` · ${o.waiterName}` : ''}
            </span>
            <span className="mt-auto flex flex-wrap gap-1">
              {o.readyCount > 0 && <Badge tone="success" icon="check">готово {o.readyCount}</Badge>}
              {o.newCount > 0 && <Badge tone="warning">не отправлено {o.newCount}</Badge>}
            </span>
          </>
        ) : (
          <span className="mt-auto text-[13px] text-money-in">свободен</span>
        )}
        {nextRes.get(t.id) && (
          <span className={cn('text-[12px]', o && new Date(nextRes.get(t.id)!.startsAt).getTime() - now < 45 * 60_000 ? 'font-semibold text-money-debt' : 'text-muted-foreground')}>
            бронь {formatTime(nextRes.get(t.id)!.startsAt)} · {nextRes.get(t.id)!.customerName} · {nextRes.get(t.id)!.guests} гост.
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <Toolbar updatedAt={board.updatedAt} onRefresh={board.refresh}>
        {can('kitchen.view') && (
          <Button tone="secondary" size="sm" icon="timer" onClick={() => navigate('/kitchen')}>
            Кухня
          </Button>
        )}
        <Button tone="secondary" size="sm" icon="calendar" onClick={() => setBooking(true)}>
          Брони{reservations.length ? ` · ${reservations.length}` : ''}
        </Button>
        {waiter && (
          <Button tone="primary" size="sm" icon="plus" onClick={newTakeaway}>
            С собой
          </Button>
        )}
      </Toolbar>
      {board.data && tables.length > 0 && (
        <div className="flex flex-wrap gap-2 text-[13px] text-muted-foreground">
          <span>занято <b className="text-foreground">{busy}/{tables.length}</b></span>
          {ready > 0 && <span className="font-semibold text-money-in">готово к подаче: {ready}</span>}
          {takeaway.length > 0 && <span>с собой: {takeaway.length}</span>}
        </div>
      )}
      {board.error && <ErrorState message={board.error} onRetry={board.refresh} />}
      {board.loading && !board.data ? (
        <SkeletonGrid count={6} className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-2.5" />
      ) : tables.length === 0 && takeaway.length === 0 ? (
        <EmptyState
          icon="grid"
          title="Столов пока нет"
          text={can('tables.manage') ? 'Добавьте столы зала — в Настройки → Столы.' : 'Попросите администратора добавить столы. Заказ с собой можно открыть уже сейчас.'}
          action={can('tables.manage') ? <Button tone="primary" icon="plus" onClick={() => navigate('/settings?tab=tables')}>Добавить столы</Button> : undefined}
        />
      ) : (
        <>
          {zones.map((z) => (
            <section key={z || '_'} className="flex flex-col gap-2">
              {zones.length > 1 && <div className={sectionTitle}>{z || 'Зал'}</div>}
              <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-2.5 min-[600px]:grid-cols-[repeat(auto-fill,minmax(170px,1fr))]">
                {tables.filter((t) => t.zone === z).map(card)}
              </div>
            </section>
          ))}
          {takeaway.length > 0 && (
            <section className="flex flex-col gap-2">
              <div className={sectionTitle}>
                <Icon name="box" size={20} /> С собой
              </div>
              <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-2.5 min-[600px]:grid-cols-[repeat(auto-fill,minmax(170px,1fr))]">
                {takeaway.map((o) => (
                  <button key={o.id} type="button" onClick={() => setOpened(o)} className="flex min-h-[90px] flex-col items-start gap-1 rounded-lg border border-primary bg-[var(--accent-soft)] p-3 text-left">
                    <b className="truncate">{o.label || 'С собой'}</b>
                    <b className="font-mono tabular-nums">{formatUZS(o.total)}</b>
                    <span className="mt-auto flex flex-wrap gap-1">
                      {o.readyCount > 0 && <Badge tone="success" icon="check">готово {o.readyCount}</Badge>}
                      {o.newCount > 0 && <Badge tone="warning">не отправлено {o.newCount}</Badge>}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      {booking && (
        <ReservationsSheet
          tables={tables}
          canWrite={canBook}
          onClose={() => {
            setBooking(false);
            board.refresh();
          }}
          onArrived={(orderId) => {
            setBooking(false);
            void openById(orderId);
          }}
        />
      )}
      {opened && (
        <OrderSheet
          key={opened.id}
          initial={opened}
          tables={tables}
          servicePct={board.data?.servicePct ?? 0}
          onClose={() => {
            setOpened(null);
            board.refresh();
          }}
          onChanged={board.refresh}
        />
      )}
    </div>
  );
}
