import { useState } from 'react';
import { api } from '../../shared/api';
import { useAuth } from '../../shared/auth';
import { usePolling } from '../../shared/hooks';
import { formatUZS } from '../../shared/format';
import { Badge, Button, EmptyState, ErrorState, Toolbar, cardItem, cardList, itemMain, itemSub, itemTitle, useAction } from '../../shared/ui/index';
import type { Board, Room, Stay } from './types';
import { GroupStay, Minibar, NewRoom, NewStay, Prepay } from './ui/sheets';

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
  const board = usePolling(() => api<Board>('/api/hotel/board'), 15000);
  const [room, setRoom] = useState(false);
  const [group, setGroup] = useState(false);
  const [stayRoom, setStayRoom] = useState<Room | null>(null);
  const [chargeStay, setChargeStay] = useState<Stay | null>(null);
  const [prepayStay, setPrepayStay] = useState<Stay | null>(null);

  const act = (path: string, body: unknown, success: string) =>
    run(() => api(path, { method: 'POST', body }), { success }).then(() => board.refresh());
  const groups = board.data ? arrivalGroups(board.data.rooms, board.data.today) : [];

  return (
    <div>
      <Toolbar updatedAt={board.updatedAt} onRefresh={board.refresh} loading={board.loading}>
        {can('hotel.manage') && <Button tone="secondary" icon="users" onClick={() => setGroup(true)}>Группа</Button>}
        {can('hotel.manage') && <Button tone="primary" icon="plus" onClick={() => setRoom(true)}>Номер</Button>}
      </Toolbar>
      {board.data && (
        <div className="mb-3 flex flex-wrap gap-2 text-[13px] text-muted-foreground">
          <span>Сегодня {board.data.today}</span>
          <Badge>Заезд {board.data.arrivals}</Badge>
          <Badge tone="info">Живут {board.data.inHouse}</Badge>
          <Badge tone="warning">Выезд {board.data.departures}</Badge>
        </div>
      )}
      {can('hotel.manage') && groups.map((g) => (
        <div key={g.phone} className="mb-3">
          <Button size="sm" disabled={pending} onClick={() => act('/api/hotel/stays/check-in-group', { stayIds: g.ids }, 'Группа заселена')}>
            Заселить {g.name}: {g.ids.length} номера
          </Button>
        </div>
      ))}
      {board.error && <ErrorState message={board.error} onRetry={board.refresh} />}
      {!board.loading && !board.data?.rooms.length && <EmptyState icon="moon" title="Номеров ещё нет" text="Добавьте номер: название, кровати и цена ночи." />}
      <div className={cardList}>
        {(board.data?.rooms ?? []).map((r) => {
          const live = r.stays.find((s) => s.status === 'in_house') ?? r.stays[0];
          return (
            <article key={r.id} {...cardItem()}>
              <div className={itemMain}>
                <div className={itemTitle}>{r.name}{r.floor ? ` · ${r.floor}` : ''}</div>
                <div className={itemSub}>{r.beds} кр. · {formatUZS(r.nightlyRate)} / ночь{r.weekendRate ? ` · выходные ${formatUZS(r.weekendRate)}` : ''}</div>
                {live && <div className={itemSub}>{live.guestName || live.phone || 'Гость'} · {live.arrivesOn} — {live.departsOn} · {live.nights} ноч.{live.weekendNights ? `, из них выходных ${live.weekendNights}` : ''}{live.extras ? ` · мини-бар ${formatUZS(live.extras)}` : ''}{live.prepaid ? ` · предоплата ${formatUZS(live.prepaid)}` : ''}</div>}
              </div>
              <div className="flex flex-col items-end gap-2">
                <Badge tone={r.status === 'occupied' ? 'warning' : r.status === 'dirty' ? 'danger' : r.status === 'free' ? 'success' : 'neutral'}>{ROOM[r.status]}</Badge>
                {can('hotel.manage') && r.status !== 'occupied' && r.status !== 'closed' && (
                  <Button size="sm" onClick={() => setStayRoom(r)}>Заселить</Button>
                )}
                {live?.status === 'booked' && can('hotel.manage') && board.data && board.data.today >= live.arrivesOn && (
                  <Button size="sm" disabled={pending} onClick={() => act(`/api/hotel/stays/${live.id}/check-in`, {}, 'Гость заселён')}>Заезд</Button>
                )}
                {live && can('hotel.pay') && live.due > 0 && (
                  <Button size="sm" disabled={pending} onClick={() => setPrepayStay(live)}>Предоплата</Button>
                )}
                {live?.status === 'in_house' && hasModule('bar') && can('hotel.manage') && (
                  <Button size="sm" disabled={pending} onClick={() => setChargeStay(live)}>Мини-бар</Button>
                )}
                {live?.status === 'in_house' && can('hotel.pay') && (
                  <>
                    <Button size="sm" tone="primary" disabled={pending} onClick={() => act(`/api/hotel/stays/${live.id}/checkout`, { method: 'cash' }, 'Выезд оплачен')}>Выезд, наличные</Button>
                    <Button size="sm" disabled={pending} onClick={() => act(`/api/hotel/stays/${live.id}/checkout`, { method: 'card' }, 'Выезд оплачен')}>Карта</Button>
                  </>
                )}
                {live?.status === 'booked' && can('hotel.manage') && (
                  <Button size="sm" tone="ghost" disabled={pending} onClick={() => act(`/api/hotel/stays/${live.id}/cancel`, {}, 'Бронь отменена')}>Отменить бронь</Button>
                )}
                {r.status === 'dirty' && can('hotel.manage') && (
                  <Button size="sm" disabled={pending} onClick={() => act(`/api/hotel/rooms/${r.id}/clean`, {}, 'Номер убран')}>Убрано</Button>
                )}
              </div>
            </article>
          );
        })}
      </div>
      {room && <NewRoom onClose={() => setRoom(false)} onDone={() => { setRoom(false); board.refresh(); }} />}
      {group && <GroupStay rooms={board.data?.rooms ?? []} today={board.data?.today ?? ''} onClose={() => setGroup(false)} onDone={() => { setGroup(false); board.refresh(); }} />}
      {stayRoom && <NewStay room={stayRoom} today={board.data?.today ?? ''} onClose={() => setStayRoom(null)} onDone={() => { setStayRoom(null); board.refresh(); }} />}
      {chargeStay && <Minibar stayId={chargeStay.id} onClose={() => setChargeStay(null)} onDone={() => { setChargeStay(null); board.refresh(); }} />}
      {prepayStay && <Prepay stay={prepayStay} onClose={() => setPrepayStay(null)} onDone={() => { setPrepayStay(null); board.refresh(); }} />}
    </div>
  );
}
