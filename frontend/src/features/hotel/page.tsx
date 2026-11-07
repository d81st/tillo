import { useState } from 'react';
import { api } from '../../shared/api';
import { useAuth } from '../../shared/auth';
import { usePolling } from '../../shared/hooks';
import { formatUZS } from '../../shared/format';
import { Badge, Button, EmptyState, ErrorState, Field, Sheet, SheetActions, Toolbar, cardItem, cardList, itemMain, itemSub, itemTitle, useAction } from '../../shared/ui/index';
import type { Product } from '../../shared/types';
import { Input } from '@/components/ui/input';

interface Stay {
  id: number;
  guestName: string;
  phone: string;
  arrivesOn: string;
  departsOn: string;
  nightlyRate: number;
  weekendRate: number | null;
  status: 'booked' | 'in_house';
  nights: number;
  weekendNights: number;
  amount: number;
  extras: number;
  prepaid: number;
  due: number;
}
interface Room {
  id: number;
  name: string;
  floor: string;
  beds: number;
  nightlyRate: number;
  weekendRate: number | null;
  status: 'free' | 'occupied' | 'dirty' | 'closed';
  stays: Stay[];
}
interface Board {
  today: string;
  arrivals: number;
  inHouse: number;
  departures: number;
  rooms: Room[];
}

const ROOM = { free: 'Свободен', occupied: 'Занят', dirty: 'Уборка', closed: 'Закрыт' } as const;

/** Номера гостиницы: бронь, заезд, оплата ночей при выезде, уборка. */
export default function HotelPage() {
  const { can, hasModule } = useAuth();
  const { run, pending } = useAction();
  const board = usePolling(() => api<Board>('/api/hotel/board'), 15000);
  const [room, setRoom] = useState(false);
  const [stayRoom, setStayRoom] = useState<Room | null>(null);
  const [chargeStay, setChargeStay] = useState<Stay | null>(null);
  const [prepayStay, setPrepayStay] = useState<Stay | null>(null);

  const act = (path: string, body: unknown, success: string) =>
    run(() => api(path, { method: 'POST', body }), { success }).then(() => board.refresh());

  return (
    <div>
      <Toolbar updatedAt={board.updatedAt} onRefresh={board.refresh} loading={board.loading}>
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
      {stayRoom && <NewStay room={stayRoom} today={board.data?.today ?? ''} onClose={() => setStayRoom(null)} onDone={() => { setStayRoom(null); board.refresh(); }} />}
      {chargeStay && <Minibar stayId={chargeStay.id} onClose={() => setChargeStay(null)} onDone={() => { setChargeStay(null); board.refresh(); }} />}
      {prepayStay && <Prepay stay={prepayStay} onClose={() => setPrepayStay(null)} onDone={() => { setPrepayStay(null); board.refresh(); }} />}
    </div>
  );
}

function NewRoom({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [name, setName] = useState('');
  const [floor, setFloor] = useState('');
  const [beds, setBeds] = useState('1');
  const [rate, setRate] = useState('');
  const [weekend, setWeekend] = useState('');
  const save = () => run(() => api('/api/hotel/rooms', { method: 'POST', body: { name, floor, beds: Number(beds) || 1, nightlyRate: Number(rate) || 0, weekendRate: weekend ? Number(weekend) : null } }), { success: 'Номер добавлен' }).then(onDone);
  return (
    <Sheet title="Новый номер" onClose={onClose} footer={<SheetActions onCancel={onClose} primaryText="Сохранить" onPrimary={save} loading={pending} disabled={!name.trim()} />}>
      <div className="flex flex-col gap-3">
        <Field label="Номер"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="204" /></Field>
        <Field label="Этаж"><Input value={floor} onChange={(e) => setFloor(e.target.value)} /></Field>
        <Field label="Кроватей"><Input value={beds} onChange={(e) => setBeds(e.target.value)} inputMode="numeric" /></Field>
        <Field label="Цена ночи, сум"><Input value={rate} onChange={(e) => setRate(e.target.value.replace(/\D/g, ''))} inputMode="numeric" /></Field>
        <Field label="Выходные, сум" hint="Пятница и суббота. Пусто — как в будни"><Input value={weekend} onChange={(e) => setWeekend(e.target.value.replace(/\D/g, ''))} inputMode="numeric" /></Field>
      </div>
    </Sheet>
  );
}

function NewStay({ room, today, onClose, onDone }: { room: Room; today: string; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [guestName, setGuestName] = useState('');
  const [phone, setPhone] = useState('');
  const [arrivesOn, setArrives] = useState(today);
  const [departsOn, setDeparts] = useState('');
  const [checkIn, setCheckIn] = useState(room.status === 'free');
  const save = () => run(() => api('/api/hotel/stays', {
    method: 'POST',
    body: { roomId: room.id, guestName, phone, arrivesOn, departsOn, checkIn },
  }), { success: checkIn ? 'Гость заселён' : 'Бронь создана' }).then(onDone);
  return (
    <Sheet title={`Номер ${room.name}`} onClose={onClose} footer={<SheetActions onCancel={onClose} primaryText={checkIn ? 'Заселить' : 'Забронировать'} onPrimary={save} loading={pending} disabled={!arrivesOn || !departsOn || departsOn <= arrivesOn} />}>
      <div className="flex flex-col gap-3">
        <Field label="Гость"><Input value={guestName} onChange={(e) => setGuestName(e.target.value)} /></Field>
        <Field label="Телефон"><Input value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        <Field label="Заезд"><Input type="date" value={arrivesOn} onChange={(e) => setArrives(e.target.value)} /></Field>
        <Field label="Выезд"><Input type="date" value={departsOn} onChange={(e) => setDeparts(e.target.value)} /></Field>
        {room.status !== 'occupied' && (
          <label className="flex items-center gap-2 text-[14px]">
            <input type="checkbox" checked={checkIn} onChange={(e) => setCheckIn(e.target.checked)} />
            Заселить сейчас
          </label>
        )}
      </div>
    </Sheet>
  );
}

function Prepay({ stay, onClose, onDone }: { stay: Stay; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [amount, setAmount] = useState(String(Math.min(stay.due, stay.nightlyRate) || stay.due));
  const pay = (method: 'cash' | 'card') => run(() => api(`/api/hotel/stays/${stay.id}/prepay`, { method: 'POST', body: { method, amount: Number(amount) || 0 } }), { success: 'Предоплата принята' }).then(onDone);
  return (
    <Sheet title="Предоплата" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <Field label="Сумма, сум" hint={`Осталось ${formatUZS(stay.due)}`}><Input value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} inputMode="numeric" /></Field>
        <div className="flex gap-2">
          <Button tone="primary" disabled={pending} onClick={() => pay('cash')}>Наличные</Button>
          <Button disabled={pending} onClick={() => pay('card')}>Карта</Button>
        </div>
      </div>
    </Sheet>
  );
}

function Minibar({ stayId, onClose, onDone }: { stayId: number; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const products = usePolling(() => api<Product[]>('/api/products'), 0);
  const [q, setQ] = useState('');
  const found = (products.data ?? []).filter((p) => p.isActive && !p.byWeight && p.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8);
  const add = (productId: number) => run(() => api(`/api/hotel/stays/${stayId}/charges`, { method: 'POST', body: { productId, qty: 1 } }), { success: 'Записано на номер' }).then(onDone);
  return (
    <Sheet title="Мини-бар и услуги" onClose={onClose}>
      <Field label="Товар из каталога"><Input value={q} placeholder="Название" onChange={(e) => setQ(e.target.value)} /></Field>
      <div className="mt-2 flex flex-col gap-2">
        {found.map((p) => (
          <button key={p.id} type="button" className="flex justify-between gap-2 rounded-md border border-border px-3 py-2 text-left" disabled={pending} onClick={() => add(p.id)}>
            <span>{p.name}</span><b className="tabular-nums">{formatUZS(p.price)}</b>
          </button>
        ))}
      </div>
    </Sheet>
  );
}
