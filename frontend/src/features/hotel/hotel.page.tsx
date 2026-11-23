import { useState } from 'react';
import { useAuth } from '../../shared/auth';
import { usePolling } from '../../shared/hooks';
import { formatPhone, formatUZS } from '../../shared/format';
import { Badge, Button, EmptyState, ErrorState, Toolbar, cardItem, cardList, cardListCols, itemMain, itemSub, itemTitle, useAction } from '../../shared/ui';
import type { Board, Room, Stay } from './hotel.types';
import Chessboard from './components/Chessboard';
import { CancelStay, Checkout, GroupStay, Minibar, NewRoom, NewStay, Prepay, SeasonsSheet } from './components/sheets';
import { cn } from '@/lib/utils';
import * as hotelApi from './hotel.api';

/** «7 ноября» из ГГГГ-ММ-ДД без сдвига часового пояса */
const dayMonth = (ymd: string) => new Date(`${ymd}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });

const ROOM = { free: 'Свободен', occupied: 'Занят', dirty: 'Уборка', closed: 'Закрыт' } as const;

/** Брони одного телефона, которым уже можно заехать. */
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

/** Номера гостиницы: бронь, заезд, оплата ночей при выезде, уборка. */
export default function HotelPage() {
  const { can, hasModule } = useAuth();
  const { run, pending } = useAction();
  const board = usePolling(() => hotelApi.loadBoard<Board>(), 15000);
  const [room, setRoom] = useState(false);
  const [grid, setGrid] = useState(false);
  const [seasons, setSeasons] = useState(false);
  const [group, setGroup] = useState(false);
  const [stayRoom, setStayRoom] = useState<Room | null>(null);
  const [chargeStay, setChargeStay] = useState<Stay | null>(null);
  const [prepayStay, setPrepayStay] = useState<Stay | null>(null);
  const [checkoutStay, setCheckoutStay] = useState<Stay | null>(null);
  const [cancelStay, setCancelStay] = useState<Stay | null>(null);

  const act = (request: () => Promise<unknown>, success: string) => run(request, { success }).then(() => board.refresh());
  const groups = board.data ? arrivalGroups(board.data.rooms, board.data.today) : [];

  return (
    <div>
      <Toolbar updatedAt={board.updatedAt} onRefresh={board.refresh} loading={board.loading}>
        {can('hotel.manage') && <Button tone="secondary" icon="calendar" onClick={() => setGrid((v) => !v)}>{grid ? 'Карточки' : 'Шахматка'}</Button>}
        {can('settings.manage') && <Button tone="secondary" icon="tag" onClick={() => setSeasons(true)}>Сезоны</Button>}
        {can('hotel.manage') && <Button tone="secondary" icon="users" onClick={() => setGroup(true)}>Группа</Button>}
        {can('settings.manage') && <Button tone="primary" icon="plus" onClick={() => setRoom(true)}>Номер</Button>}
      </Toolbar>
      {board.data && (
        <div className="mb-3 flex flex-wrap gap-2 text-[13px] text-muted-foreground">
          <span>Сегодня {dayMonth(board.data.today)}</span>
          <Badge>Заезд {board.data.arrivals}</Badge>
          <Badge tone="info">Живут {board.data.inHouse}</Badge>
          <Badge tone="warning">Выезд {board.data.departures}</Badge>
        </div>
      )}
      {can('hotel.manage') && groups.map((g) => (
        <div key={g.phone} className="mb-3">
          <Button size="sm" disabled={pending} onClick={() => act(() => hotelApi.checkInGroup(g.ids), 'Группа заселена')}>
            Заселить {g.name}: {g.ids.length} номера
          </Button>
        </div>
      ))}
      {board.error && <ErrorState message={board.error} onRetry={board.refresh} />}
      {!board.loading && !board.data?.rooms.length && <EmptyState icon="moon" title="Номеров ещё нет" text={can('settings.manage') ? 'Добавьте номер: название, кровати и цена ночи.' : 'Номера и цены заводит владелец или администратор.'} />}
      {grid && board.data && <Chessboard rooms={board.data.rooms} today={board.data.today} />}
      {!grid && <div className={cn(cardList, cardListCols)}>
        {(board.data?.rooms ?? []).map((r) => {
          const live = r.stays.find((s) => s.status === 'in_house') ?? r.stays[0];
          const later = r.stays.filter((s) => s !== live).length;
          const canArrive = live?.status === 'booked' && can('hotel.manage') && !!board.data && board.data.today >= live.arrivesOn;
          return (
            <article key={r.id} {...cardItem()} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <div className="flex items-start gap-2">
                <div className={itemMain}>
                  <div className={itemTitle}>Номер {r.name}{r.floor ? ` · ${r.floor} этаж` : ''}</div>
                  <div className={itemSub}>{r.beds} кр. · {formatUZS(r.nightlyRate)} / ночь{r.weekendRate ? ` · пт–сб ${formatUZS(r.weekendRate)}` : ''}</div>
                </div>
                <Badge tone={r.status === 'occupied' ? 'warning' : r.status === 'dirty' ? 'danger' : r.status === 'free' ? 'success' : 'neutral'}>{ROOM[r.status]}</Badge>
              </div>
              {live && (
                <div className="flex flex-col gap-0.5 rounded-md bg-surface-2 px-3 py-2 text-[13.5px]">
                  <div className="flex items-baseline justify-between gap-2">
                    <b className="min-w-0 truncate">{live.guestName || formatPhone(live.phone) || 'Гость'}{live.passport ? ` · ${live.passport}` : ''}</b>
                    <span className="shrink-0 text-[12.5px] text-muted-foreground">{live.status === 'in_house' ? 'живёт' : 'бронь'}</span>
                  </div>
                  <span className="text-muted-foreground">
                    {dayMonth(live.arrivesOn)} — {dayMonth(live.departsOn)} · {live.nights} ноч.{live.weekendNights ? ` (пт–сб: ${live.weekendNights})` : ''}
                  </span>
                  {(live.extras > 0 || live.prepaid > 0) && (
                    <span className="text-muted-foreground">
                      {live.extras > 0 ? `мини-бар ${formatUZS(live.extras)}` : ''}
                      {live.extras > 0 && live.prepaid > 0 ? ' · ' : ''}
                      {live.prepaid > 0 ? `предоплата ${formatUZS(live.prepaid)}` : ''}
                    </span>
                  )}
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="text-muted-foreground">{live.status === 'in_house' ? 'К оплате при выезде сегодня' : 'Остаток по брони'}</span>
                    <b className="tabular-nums">{formatUZS(live.status === 'in_house' ? live.checkout.due : live.due)}</b>
                  </span>
                </div>
              )}
              {later > 0 && <div className="text-[12.5px] text-muted-foreground">Ещё броней на этот номер: {later}</div>}
              <div className="flex flex-wrap gap-1.5 [&_[data-slot=button]]:flex-[1_1_auto]">
                {live?.status === 'in_house' && can('hotel.pay') && (
                  <Button size="sm" tone="primary" icon="cash" disabled={pending} onClick={() => setCheckoutStay(live)}>Выезд</Button>
                )}
                {canArrive && <Button size="sm" tone="primary" disabled={pending} onClick={() => act(() => hotelApi.checkInStay(live.id), 'Гость заселён')}>Заезд</Button>}
                {can('hotel.manage') && r.status !== 'occupied' && r.status !== 'closed' && (
                  <Button size="sm" icon="plus" onClick={() => setStayRoom(r)}>{live ? 'Бронь' : 'Заселить'}</Button>
                )}
                {live?.status === 'in_house' && hasModule('bar') && can('hotel.manage') && (
                  <Button size="sm" icon="cup" disabled={pending} onClick={() => setChargeStay(live)}>Мини-бар</Button>
                )}
                {live && can('hotel.pay') && live.due > 0 && (
                  <Button size="sm" disabled={pending} onClick={() => setPrepayStay(live)}>Предоплата</Button>
                )}
                {r.status === 'dirty' && can('hotel.manage') && (
                  <Button size="sm" tone="success" icon="check" disabled={pending} onClick={() => act(() => hotelApi.cleanRoom(r.id), 'Номер убран')}>Убрано</Button>
                )}
                {live?.status === 'booked' && can('hotel.manage') && (
                  <Button size="sm" tone="ghost" disabled={pending} onClick={() => setCancelStay(live)}>Отменить бронь</Button>
                )}
              </div>
            </article>
          );
        })}
      </div>}
      {room && <NewRoom onClose={() => setRoom(false)} onDone={() => { setRoom(false); board.refresh(); }} />}
      {seasons && <SeasonsSheet onClose={() => setSeasons(false)} />}
      {group && <GroupStay rooms={board.data?.rooms ?? []} today={board.data?.today ?? ''} onClose={() => setGroup(false)} onDone={() => { setGroup(false); board.refresh(); }} />}
      {stayRoom && <NewStay room={stayRoom} today={board.data?.today ?? ''} onClose={() => setStayRoom(null)} onDone={() => { setStayRoom(null); board.refresh(); }} />}
      {chargeStay && <Minibar stayId={chargeStay.id} onClose={() => setChargeStay(null)} onDone={() => { setChargeStay(null); board.refresh(); }} />}
      {checkoutStay && <Checkout stay={checkoutStay} onClose={() => setCheckoutStay(null)} onDone={() => { setCheckoutStay(null); board.refresh(); }} />}
      {cancelStay && <CancelStay stay={cancelStay} canRefund={can('hotel.pay')} onClose={() => setCancelStay(null)} onDone={() => { setCancelStay(null); board.refresh(); }} />}
      {prepayStay && <Prepay stay={prepayStay} onClose={() => setPrepayStay(null)} onDone={() => { setPrepayStay(null); board.refresh(); }} />}
    </div>
  );
}
