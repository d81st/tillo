import { useState } from 'react';
import { api } from '../../../shared/api';
import { usePolling } from '../../../shared/hooks';
import { formatUZS } from '../../../shared/format';
import { Button, Field, Sheet, SheetActions, useAction } from '../../../shared/ui/index';
import type { Product } from '../../../shared/types';
import { Input } from '@/components/ui/input';
import type { Room, Stay } from '../types';

export function NewRoom({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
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

export function NewStay({ room, today, onClose, onDone }: { room: Room; today: string; onClose: () => void; onDone: () => void }) {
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

/** Несколько свободных номеров на одного гостя и одни даты. */
export function GroupStay({ rooms, today, onClose, onDone }: { rooms: Room[]; today: string; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const free = rooms.filter((r) => r.status === 'free');
  const [picked, setPicked] = useState<number[]>([]);
  const [guestName, setGuestName] = useState('');
  const [phone, setPhone] = useState('');
  const [arrivesOn, setArrives] = useState(today);
  const [departsOn, setDeparts] = useState('');
  const [checkIn, setCheckIn] = useState(true);
  const toggle = (id: number) => setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const save = () => run(() => api('/api/hotel/groups', {
    method: 'POST',
    body: { roomIds: picked, guestName, phone, arrivesOn, departsOn, checkIn },
  }), { success: checkIn ? 'Группа заселена' : 'Группа забронирована' }).then(onDone);
  return (
    <Sheet title="Группа" onClose={onClose} footer={<SheetActions onCancel={onClose} primaryText={checkIn ? 'Заселить' : 'Забронировать'} onPrimary={save} loading={pending} disabled={picked.length < 2 || !arrivesOn || !departsOn || departsOn <= arrivesOn} />}>
      <div className="flex flex-col gap-3">
        <Field label="Номера" hint="Минимум два свободных">
          <div className="flex flex-col gap-1.5">
            {free.map((r) => (
              <label key={r.id} className="flex items-center gap-2 text-[14px]">
                <input type="checkbox" checked={picked.includes(r.id)} onChange={() => toggle(r.id)} />
                {r.name}{r.floor ? ` · ${r.floor}` : ''}
              </label>
            ))}
            {free.length < 2 && <span className="text-[13px] text-muted-foreground">Свободных номеров меньше двух.</span>}
          </div>
        </Field>
        <Field label="Гость"><Input value={guestName} onChange={(e) => setGuestName(e.target.value)} /></Field>
        <Field label="Телефон"><Input value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        <Field label="Заезд"><Input type="date" value={arrivesOn} onChange={(e) => setArrives(e.target.value)} /></Field>
        <Field label="Выезд"><Input type="date" value={departsOn} onChange={(e) => setDeparts(e.target.value)} /></Field>
        <label className="flex items-center gap-2 text-[14px]">
          <input type="checkbox" checked={checkIn} onChange={(e) => setCheckIn(e.target.checked)} />
          Заселить сейчас
        </label>
      </div>
    </Sheet>
  );
}

export function Prepay({ stay, onClose, onDone }: { stay: Stay; onClose: () => void; onDone: () => void }) {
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

export function Minibar({ stayId, onClose, onDone }: { stayId: number; onClose: () => void; onDone: () => void }) {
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
