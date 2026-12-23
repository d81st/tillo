import { createMemo, createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatPhone, formatTime, formatUZS, methodLabel } from '@/shared/format';
import { refundText } from '@/core/payments/payments.choice';
import { useAuth } from '@/solid/shared/auth';
import { createLiveQuery } from '@/solid/shared/hooks';
import { usePageRefresh } from '@/solid/shared/summary';
import { Badge, Button, EmptyState, ErrorState, Toolbar, cardItem, cardList, cardListCols, itemMain, itemSide, itemSub, itemTitle, sectionTitle, useAction, useConfirm, useToast } from '@/solid/shared/ui';
import type { LeftStay, Room, Stay } from './hotel.types';
import Chessboard from './components/Chessboard.solid';
import { CancelStay, Checkout, GroupStay, Minibar, NewRoom, NewStay, Prepay, SeasonsSheet } from './components/sheets.solid';
import { rpc } from '@/shared/rpc';

/** «7 ноября» из ГГГГ-ММ-ДД без сдвига часового пояса */
const dayMonth = (ymd: string) => new Date(`${ymd}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });

const ROOM = { free: 'Свободен', occupied: 'Занят', dirty: 'Уборка', closed: 'Закрыт' } as const;

/** Брони одного телефона, которым уже можно заехать */
function arrivalGroups(rooms: Room[], today: string): Array<{ phone: string; name: string; ids: number[] }> {
  const byPhone = new Map<string, { name: string; ids: number[] }>();
  for (const room of rooms) {
    for (const stay of room.stays) {
      const phone = stay.phone.trim();
      if (stay.status !== 'booked' || !phone || stay.arrivesOn > today) continue;
      const cur = byPhone.get(phone) ?? { name: stay.guestName || phone, ids: [] };
      cur.ids.push(stay.id);
      byPhone.set(phone, cur);
    }
  }
  return [...byPhone.entries()].filter(([, g]) => g.ids.length > 1).map(([phone, g]) => ({ phone, ...g }));
}

/**
 * Номера гостиницы: бронь, заезд, оплата ночей при выезде, уборка. Живые данные (тема hotel): заезд, выезд, уборка
 * или бронь с другого устройства видны сразу — раньше доска спрашивала сервер раз в 15 секунд; опрос остался только
 * на случай, когда канал живых данных оборвался.
 */
export default function HotelPage() {
  const { can, hasModule } = useAuth();
  const { run, pending } = useAction();
  const board = createLiveQuery({ fetch: () => rpc.hotel.board(), topics: ['hotel'], pollMs: 15000 });
  usePageRefresh(board.refresh);
  const [room, setRoom] = createSignal(false);
  const [grid, setGrid] = createSignal(false);
  const [seasons, setSeasons] = createSignal(false);
  const [group, setGroup] = createSignal(false);
  const [stayRoom, setStayRoom] = createSignal<Room | null>(null);
  const [chargeStay, setChargeStay] = createSignal<Stay | null>(null);
  const [prepayStay, setPrepayStay] = createSignal<Stay | null>(null);
  const [checkoutStay, setCheckoutStay] = createSignal<Stay | null>(null);
  const [cancelStay, setCancelStay] = createSignal<Stay | null>(null);

  const act = (request: () => Promise<unknown>, success: string) => run(request, { success }).then(() => board.refresh());
  const b = () => board.data();
  const groups = createMemo(() => (b() ? arrivalGroups(b()!.rooms, b()!.today) : []));
  const confirm = useConfirm();
  const toast = useToast();
  /** Ошиблись способом или суммой, забыли мини-бар: деньги назад, счёт снова ждёт оплаты */
  const unpay = async (s: LeftStay) => {
    const c = await confirm({
      title: 'Отменить оплату выезда?',
      message: `${s.guestName}, номер ${s.roomName}, ${formatUZS(s.total)}. Деньги вернутся гостю, а счёт снова будет ждать оплаты: поправьте мини-бар и примите её как надо.`,
      confirmText: 'Отменить оплату',
      danger: true,
      reason: { label: 'Причина', required: true },
    });
    if (!c.ok) return;
    const r = await run(() => rpc.hotel.stays.unpay({ id: s.id, reason: c.reason ?? '' }));
    if (!r) return;
    toast.success(`Оплата отменена, счёт ждёт оплаты. ${refundText(r.refunded)}`.trim());
    void board.refresh();
  };
  const refreshAnd = (close: () => void) => () => {
    close();
    void board.refresh();
  };

  return (
    <div>
      <Toolbar updatedAt={board.updatedAt()} onRefresh={board.refresh} loading={board.loading()}>
        <Show when={can('hotel.manage')}>
          <Button tone="secondary" icon="calendar" onClick={() => setGrid((v) => !v)}>
            {grid() ? 'Карточки' : 'Шахматка'}
          </Button>
        </Show>
        <Show when={can('settings.manage')}>
          <Button tone="secondary" icon="tag" onClick={() => setSeasons(true)}>
            Сезоны
          </Button>
        </Show>
        <Show when={can('hotel.manage')}>
          <Button tone="secondary" icon="users" onClick={() => setGroup(true)}>
            Группа
          </Button>
        </Show>
        <Show when={can('settings.manage')}>
          <Button tone="primary" icon="plus" onClick={() => setRoom(true)}>
            Номер
          </Button>
        </Show>
      </Toolbar>
      <Show when={b()}>
        <div class="mb-3 flex flex-wrap gap-2 text-[13px] text-muted-foreground">
          <span>Сегодня {dayMonth(b()!.today)}</span>
          <Badge>Заезд {b()!.arrivals}</Badge>
          <Badge tone="info">Живут {b()!.inHouse}</Badge>
          <Badge tone="warning">Выезд {b()!.departures}</Badge>
        </div>
      </Show>
      <Show when={can('hotel.manage')}>
        <For each={groups()}>
          {(g) => (
            <div class="mb-3">
              <Button size="sm" disabled={pending()} onClick={() => void act(() => rpc.hotel.stays.checkInGroup({ stayIds: g.ids }), 'Группа заселена')}>
                Заселить {g.name}: {g.ids.length} номера
              </Button>
            </div>
          )}
        </For>
      </Show>
      {/* Уехали, а счёт открыт — выше номеров: пока не рассчитаны, смену не сдать */}
      <Show when={(b()?.unpaid.length ?? 0) > 0}>
        <div class={sectionTitle}>Выезд не оплачен</div>
        <div class={cn(cardList, cardListCols, 'mb-4')}>
          <For each={b()!.unpaid}>
            {(s) => (
              <article {...cardItem()} style={{ 'flex-direction': 'column', 'align-items': 'stretch' }}>
                <div class="flex items-start gap-2">
                  <div class={itemMain}>
                    <div class={itemTitle}>{s.guestName || formatPhone(s.phone) || 'Гость'}</div>
                    <div class={itemSub}>
                      номер {s.roomName} · {s.checkout.nights} ноч.{s.extras > 0 ? ` · мини-бар ${formatUZS(s.extras)}` : ''}
                      {s.prepaid > 0 ? ` · предоплата ${formatUZS(s.prepaid)}` : ''}
                    </div>
                  </div>
                  <b class="tabular-nums">{s.checkout.refund > 0 ? `вернуть ${formatUZS(s.checkout.refund)}` : formatUZS(s.checkout.due)}</b>
                </div>
                <div class="flex flex-wrap gap-1.5 [&_[data-slot=button]]:flex-[1_1_0]">
                  <Show when={can('hotel.pay')}>
                    <Button size="sm" tone="primary" icon="cash" disabled={pending()} onClick={() => setCheckoutStay(s)}>
                      Оплата
                    </Button>
                  </Show>
                  <Show when={hasModule('bar') && can('hotel.manage')}>
                    <Button size="sm" icon="cup" disabled={pending()} onClick={() => setChargeStay(s)}>
                      Мини-бар
                    </Button>
                  </Show>
                  <Show when={s.roomFree && can('hotel.manage')}>
                    <Button size="sm" disabled={pending()} onClick={() => void act(() => rpc.hotel.stays.returnToRoom({ id: s.id }), 'Гость снова в номере')}>
                      Ещё не уехал
                    </Button>
                  </Show>
                  <Show when={can('hotel.void')}>
                    <Button size="sm" tone="ghost" disabled={pending()} onClick={() => setCancelStay(s)}>
                      Списать счёт
                    </Button>
                  </Show>
                </div>
              </article>
            )}
          </For>
        </div>
      </Show>
      <Show when={board.error()}>
        <ErrorState message={board.error()} onRetry={board.refresh} />
      </Show>
      <Show when={!board.loading() && !b()?.rooms.length}>
        <EmptyState icon="moon" title="Номеров ещё нет" text={can('settings.manage') ? 'Добавьте номер: название, кровати и цена ночи.' : 'Номера и цены заводит владелец или администратор.'} />
      </Show>
      <Show when={grid() && b()}>
        <Chessboard rooms={b()!.rooms} today={b()!.today} />
      </Show>
      <Show when={!grid()}>
        <div class={cn(cardList, cardListCols)}>
          <For each={b()?.rooms ?? []}>
            {(r) => {
              const live = () => r.stays.find((s) => s.status === 'in_house') ?? r.stays[0];
              const later = () => r.stays.filter((s) => s !== live()).length;
              const canArrive = () => live()?.status === 'booked' && can('hotel.manage') && !!b() && b()!.today >= live()!.arrivesOn;
              return (
                <article {...cardItem()} style={{ 'flex-direction': 'column', 'align-items': 'stretch' }}>
                  <div class="flex items-start gap-2">
                    <div class={itemMain}>
                      <div class={itemTitle}>
                        Номер {r.name}
                        {r.floor ? ` · ${r.floor} этаж` : ''}
                      </div>
                      <div class={itemSub}>
                        {r.beds} кр. · {formatUZS(r.nightlyRate)} / ночь{r.weekendRate ? ` · пт–сб ${formatUZS(r.weekendRate)}` : ''}
                      </div>
                    </div>
                    <Badge tone={r.status === 'occupied' ? 'warning' : r.status === 'dirty' ? 'danger' : r.status === 'free' ? 'success' : 'neutral'}>{ROOM[r.status]}</Badge>
                  </div>
                  <Show when={live()}>
                    {(l) => (
                      <div class="flex flex-col gap-0.5 rounded-md bg-surface-2 px-3 py-2 text-[13.5px]">
                        <div class="flex items-baseline justify-between gap-2">
                          <b class="min-w-0 truncate">
                            {l().guestName || formatPhone(l().phone) || 'Гость'}
                            {l().passport ? ` · ${l().passport}` : ''}
                          </b>
                          <span class="shrink-0 text-[12.5px] text-muted-foreground">{l().status === 'in_house' ? 'живёт' : 'бронь'}</span>
                        </div>
                        <span class="text-muted-foreground">
                          {dayMonth(l().arrivesOn)} — {dayMonth(l().departsOn)} · {l().nights} ноч.{l().weekendNights ? ` (пт–сб: ${l().weekendNights})` : ''}
                        </span>
                        <Show when={l().extras > 0 || l().prepaid > 0}>
                          <span class="text-muted-foreground">
                            {l().extras > 0 ? `мини-бар ${formatUZS(l().extras)}` : ''}
                            {l().extras > 0 && l().prepaid > 0 ? ' · ' : ''}
                            {l().prepaid > 0 ? `предоплата ${formatUZS(l().prepaid)}` : ''}
                          </span>
                        </Show>
                        <span class="flex items-baseline justify-between gap-2">
                          <span class="text-muted-foreground">{l().status === 'in_house' ? 'К оплате при выезде сегодня' : 'Остаток по брони'}</span>
                          <b class="tabular-nums">{formatUZS(l().status === 'in_house' ? l().checkout.due : l().due)}</b>
                        </span>
                      </div>
                    )}
                  </Show>
                  <Show when={later() > 0}>
                    <div class="text-[12.5px] text-muted-foreground">Ещё броней на этот номер: {later()}</div>
                  </Show>
                  <div class="flex flex-wrap gap-1.5 [&_[data-slot=button]]:flex-[1_1_0]">
                    <Show when={live()?.status === 'in_house' && can('hotel.pay')}>
                      <Button size="sm" tone="primary" icon="cash" disabled={pending()} onClick={() => setCheckoutStay(live()!)}>
                        Выезд
                      </Button>
                    </Show>
                    <Show when={canArrive()}>
                      <Button size="sm" tone="primary" disabled={pending()} onClick={() => void act(() => rpc.hotel.stays.checkIn({ id: live()!.id }), 'Гость заселён')}>
                        Заезд
                      </Button>
                    </Show>
                    <Show when={can('hotel.manage') && r.status !== 'occupied' && r.status !== 'closed'}>
                      <Button size="sm" icon="plus" onClick={() => setStayRoom(r)}>
                        {live() || r.status !== 'free' ? 'Бронь' : 'Заселить'}
                      </Button>
                    </Show>
                    <Show when={live()?.status === 'in_house' && hasModule('bar') && can('hotel.manage')}>
                      <Button size="sm" icon="cup" disabled={pending()} onClick={() => setChargeStay(live()!)}>
                        Мини-бар
                      </Button>
                    </Show>
                    <Show when={live() && can('hotel.pay') && live()!.due > 0}>
                      <Button size="sm" disabled={pending()} onClick={() => setPrepayStay(live()!)}>
                        Предоплата
                      </Button>
                    </Show>
                    <Show when={r.status === 'dirty' && can('hotel.manage')}>
                      <Button size="sm" tone="success" icon="check" disabled={pending()} onClick={() => void act(() => rpc.hotel.rooms.clean({ id: r.id }), 'Номер убран')}>
                        Убрано
                      </Button>
                    </Show>
                    <Show when={live()?.status === 'booked' && can('hotel.manage')}>
                      <Button size="sm" tone="ghost" disabled={pending()} onClick={() => setCancelStay(live()!)}>
                        Отменить бронь
                      </Button>
                    </Show>
                  </div>
                </article>
              );
            }}
          </For>
        </div>
      </Show>
      <Show when={(b()?.left.length ?? 0) > 0 && (can('hotel.pay') || can('hotel.void'))}>
        <div class={cn(sectionTitle, 'mt-4')}>Выехали за смену</div>
        <div class={cardList}>
          <For each={b()!.left}>
            {(s) => (
              <div {...cardItem()}>
                <div class={itemMain}>
                  <div class={itemTitle}>{s.guestName}</div>
                  <div class={itemSub}>
                    номер {s.roomName} · {formatTime(s.at)}
                  </div>
                </div>
                <div class={itemSide}>
                  <b class="tabular-nums">{formatUZS(s.total)}</b>
                  <Badge>{methodLabel(s.method)}</Badge>
                </div>
                <Show when={can('hotel.void')}>
                  <Button size="sm" tone="ghost" icon="undo" disabled={pending()} onClick={() => void unpay(s)}>
                    Отменить оплату
                  </Button>
                </Show>
              </div>
            )}
          </For>
        </div>
      </Show>
      <Show when={room()}>
        <NewRoom onClose={() => setRoom(false)} onDone={refreshAnd(() => setRoom(false))} />
      </Show>
      <Show when={seasons()}>
        <SeasonsSheet onClose={() => setSeasons(false)} />
      </Show>
      <Show when={group()}>
        <GroupStay rooms={b()?.rooms ?? []} today={b()?.today ?? ''} onClose={() => setGroup(false)} onDone={refreshAnd(() => setGroup(false))} />
      </Show>
      <Show when={stayRoom()}>{(r) => <NewStay room={r()} today={b()?.today ?? ''} onClose={() => setStayRoom(null)} onDone={refreshAnd(() => setStayRoom(null))} />}</Show>
      <Show when={chargeStay()}>{(s) => <Minibar stayId={s().id} onClose={() => setChargeStay(null)} onDone={refreshAnd(() => setChargeStay(null))} />}</Show>
      <Show when={checkoutStay()}>{(s) => <Checkout stay={s()} onClose={() => setCheckoutStay(null)} onDone={refreshAnd(() => setCheckoutStay(null))} />}</Show>
      <Show when={cancelStay()}>{(s) => <CancelStay stay={s()} canRefund={can('hotel.pay')} onClose={() => setCancelStay(null)} onDone={refreshAnd(() => setCancelStay(null))} />}</Show>
      <Show when={prepayStay()}>{(s) => <Prepay stay={s()} onClose={() => setPrepayStay(null)} onDone={refreshAnd(() => setPrepayStay(null))} />}</Show>
    </div>
  );
}
