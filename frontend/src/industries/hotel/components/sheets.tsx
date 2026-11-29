import { useState } from 'react';
import { usePolling } from '../../../shared/hooks';
import { formatDate, formatUZS } from '../../../shared/format';
import { Button, Field, Sheet, SheetActions, useAction } from '../../../shared/ui';
import type { Product } from '../../../core/catalog';
import { Input } from '@/components/ui/input';
import type { Room, Stay, StayCharge } from '../hotel.types';
import { cn } from '@/lib/utils';
import { barApi } from '../../../core/bar';
import { LoyaltyBlock, loyaltyBody, type LoyaltyChoice } from '../../../core/loyalty';
import * as hotelApi from '../hotel.api';

export function NewRoom({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [name, setName] = useState('');
  const [floor, setFloor] = useState('');
  const [beds, setBeds] = useState('1');
  const [rate, setRate] = useState('');
  const [weekend, setWeekend] = useState('');
  const save = () => run(() => hotelApi.createRoom({ name, floor, beds: Number(beds) || 1, nightlyRate: Number(rate) || 0, weekendRate: weekend ? Number(weekend) : null }), { success: 'Номер добавлен' }).then(onDone);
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
  const [passport, setPassport] = useState('');
  const [arrivesOn, setArrives] = useState(today);
  const [departsOn, setDeparts] = useState('');
  const [checkIn, setCheckIn] = useState(room.status === 'free');
  const save = () => run(() => hotelApi.createStay({ roomId: room.id, guestName, phone, passport, arrivesOn, departsOn, checkIn }), { success: checkIn ? 'Гость заселён' : 'Бронь создана' }).then(onDone);
  return (
    <Sheet title={`Номер ${room.name}`} onClose={onClose} footer={<SheetActions onCancel={onClose} primaryText={checkIn ? 'Заселить' : 'Забронировать'} onPrimary={save} loading={pending} disabled={!arrivesOn || !departsOn || departsOn <= arrivesOn} />}>
      <div className="flex flex-col gap-3">
        <Field label="Гость"><Input value={guestName} onChange={(e) => setGuestName(e.target.value)} /></Field>
        <Field label="Телефон"><Input value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        <Field label="Паспорт" hint="Серия и номер. Можно не заполнять"><Input value={passport} onChange={(e) => setPassport(e.target.value)} maxLength={20} /></Field>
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
  const [passport, setPassport] = useState('');
  const [arrivesOn, setArrives] = useState(today);
  const [departsOn, setDeparts] = useState('');
  const [checkIn, setCheckIn] = useState(true);
  const toggle = (id: number) => setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const save = () => run(() => hotelApi.createGroup({ roomIds: picked, guestName, phone, passport, arrivesOn, departsOn, checkIn }), { success: checkIn ? 'Группа заселена' : 'Группа забронирована' }).then(onDone);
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
        <Field label="Паспорт"><Input value={passport} onChange={(e) => setPassport(e.target.value)} maxLength={20} /></Field>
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
  const pay = (method: 'cash' | 'card') => run(() => hotelApi.prepayStay(stay.id, { method, amount: Number(amount) || 0 }), { success: 'Предоплата принята' }).then((r) => r && onDone());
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
  const products = usePolling(() => barApi.listProducts<Product[]>(), 0);
  const charges = usePolling(() => hotelApi.listCharges<StayCharge[]>(stayId), 0, [stayId]);
  const [q, setQ] = useState('');
  const [changed, setChanged] = useState(false);
  const found = (products.data ?? []).filter((p) => p.isActive && p.forSale !== false && !p.byWeight && p.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8);
  const add = (productId: number) =>
    run(() => hotelApi.createCharge(stayId, { productId, qty: 1 }), { success: 'Записано на номер' }).then((r) => {
      if (r) { setChanged(true); charges.refresh(); }
    });
  const remove = (c: StayCharge) =>
    run(() => hotelApi.removeCharge(stayId, c.id), { success: `«${c.name}» убран из счёта` }).then((r) => {
      if (r) { setChanged(true); charges.refresh(); }
    });
  const close = () => (changed ? onDone() : onClose());
  const list = charges.data ?? [];
  const total = list.reduce((s, c) => s + c.price * c.qty, 0);
  return (
    <Sheet title="Мини-бар и услуги" onClose={close}>
      {list.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between text-[13px] text-muted-foreground">
            <span>Уже в счёте</span>
            <b className="tabular-nums text-foreground">{formatUZS(total)}</b>
          </div>
          {list.map((c) => (
            <div key={c.id} className="flex items-center gap-2 rounded-md border border-border px-3 py-1.5">
              <span className="min-w-0 flex-1 truncate">{c.name}{c.qty > 1 ? ` × ${c.qty}` : ''}</span>
              <b className="tabular-nums">{formatUZS(c.price * c.qty)}</b>
              <Button size="sm" tone="ghost" icon="trash" disabled={pending} onClick={() => remove(c)} aria-label={`Убрать ${c.name}`} title="Убрать из счёта" />
            </div>
          ))}
        </div>
      )}
      <Field label="Добавить из каталога"><Input value={q} placeholder="Название" onChange={(e) => setQ(e.target.value)} /></Field>
      <div className="flex flex-col gap-2">
        {found.map((p) => (
          <button key={p.id} type="button" className="flex justify-between gap-2 rounded-md border border-border px-3 py-2 text-left" disabled={pending} onClick={() => add(p.id)}>
            <span>{p.name}</span><b className="tabular-nums">{formatUZS(p.price)}</b>
          </button>
        ))}
      </div>
    </Sheet>
  );
}

/** Выезд: счёт по сегодняшнюю дату, к оплате или возврат лишней предоплаты */
export function Checkout({ stay, onClose, onDone }: { stay: Stay; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const c = stay.checkout;
  const early = c.nights !== stay.nights;
  // Бонусы гостя — на остаток к оплате (предоплату на баллы не меняем)
  const [loyalty, setLoyalty] = useState<LoyaltyChoice>({ customerId: null, redeem: 0 });
  const redeem = Math.min(loyalty.redeem, c.due);
  const due = c.due - redeem;
  const pay = (method: 'cash' | 'card') =>
    run(() => hotelApi.checkoutStay<{ due: number; refund: number }>(stay.id, { method, loyalty: loyaltyBody(loyalty.customerId ? { customerId: loyalty.customerId, redeem } : null) }), {
      success: c.refund > 0 ? `Выезд оформлен. Верните гостю ${formatUZS(c.refund)} ${method === 'cash' ? 'наличными' : 'на карту'}` : 'Выезд оплачен',
    }).then((r) => r && onDone());
  return (
    <Sheet
      title={`Выезд · ${stay.guestName || stay.phone || 'гость'}`}
      onClose={onClose}
      locked={pending}
      footer={
        <div className={cn('grid gap-2 [&>*]:min-w-0', due > 0 || c.refund > 0 ? 'grid-cols-2' : 'grid-cols-1')}>
          <Button tone="primary" icon="cash" loading={pending} onClick={() => pay('cash')}>{due > 0 || c.refund > 0 ? 'Наличными' : 'Оформить выезд'}</Button>
          {(due > 0 || c.refund > 0) && <Button icon="card" disabled={pending} onClick={() => pay('card')}>{c.refund > 0 ? 'На карту' : 'Картой'}</Button>}
        </div>
      }
    >
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 text-[14px] [&_dd]:text-right [&_dd]:tabular-nums [&_dt]:text-muted-foreground">
        <dt>Ночей{early ? ` (бронь на ${stay.nights})` : ''}</dt><dd>{c.nights}</dd>
        <dt>Проживание</dt><dd>{formatUZS(c.amount)}</dd>
        {stay.extras > 0 && (<><dt>Мини-бар и услуги</dt><dd>{formatUZS(stay.extras)}</dd></>)}
        {stay.prepaid > 0 && (<><dt>Предоплата</dt><dd>−{formatUZS(stay.prepaid)}</dd></>)}
        {redeem > 0 && (<><dt>Баллы гостя</dt><dd className="text-money-in">−{formatUZS(redeem)}</dd></>)}
        <dt className="font-bold text-foreground!">{c.refund > 0 ? 'Вернуть гостю' : 'К оплате'}</dt>
        <dd className={c.refund > 0 ? 'font-bold text-money-out' : 'font-bold'}>{formatUZS(c.refund > 0 ? c.refund : due)}</dd>
      </dl>
      {c.refund === 0 && <LoyaltyBlock customerId={stay.customerId ?? null} base={c.due} paidMoney={due + stay.prepaid} value={loyalty} onChange={setLoyalty} />}
      {early && <div className="text-[13px] text-muted-foreground">Ночи считаются по сегодняшний день.</div>}
    </Sheet>
  );
}

/** Отмена брони: внесённую предоплату возвращают или оставляют клубу — деньги не «повисают» */
export function CancelStay({ stay, canRefund, onClose, onDone }: { stay: Stay; canRefund: boolean; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const cancel = (prepaid?: 'cash' | 'card' | 'keep') =>
    run(() => hotelApi.cancelStay(stay.id, prepaid ? { prepaid } : {}), { success: 'Бронь отменена' }).then((r) => r && onDone());
  return (
    <Sheet title="Отменить бронь?" onClose={onClose} locked={pending}
      footer={stay.prepaid > 0 ? undefined : <SheetActions onCancel={onClose} cancelText="Не отменять" primaryText="Отменить бронь" tone="danger" onPrimary={() => cancel()} loading={pending} />}
    >
      <div className="text-[14px]">
        {stay.guestName || stay.phone || 'Гость'} · {formatDate(stay.arrivesOn)} — {formatDate(stay.departsOn)}
      </div>
      {stay.prepaid > 0 && (
        <>
          <div className="text-[14px] text-muted-foreground">
            По брони внесена предоплата <b className="text-foreground tabular-nums">{formatUZS(stay.prepaid)}</b>. Что с ней сделать?
          </div>
          <div className="flex flex-col gap-2">
            {canRefund && <Button tone="danger" icon="cash" disabled={pending} onClick={() => cancel('cash')}>Вернуть наличными из кассы</Button>}
            {canRefund && <Button tone="secondary" icon="card" disabled={pending} onClick={() => cancel('card')}>Вернуть на карту</Button>}
            <Button tone="secondary" disabled={pending} onClick={() => cancel('keep')}>Оставить клубу (без возврата)</Button>
            <Button tone="ghost" disabled={pending} onClick={onClose}>Не отменять</Button>
          </div>
        </>
      )}
    </Sheet>
  );
}

interface Season {
  id: number;
  name: string;
  startsOn: string;
  endsOn: string;
  nightlyRate: number;
  weekendRate: number | null;
  isActive: boolean;
}

/** Сезон перекрывает цену номера на свои даты. Цена уже созданной брони не меняется. */
export function SeasonsSheet({ onClose }: { onClose: () => void }) {
  const { run, pending } = useAction();
  const seasons = usePolling(() => hotelApi.listSeasons<Season[]>(), 0);
  const [name, setName] = useState('');
  const [startsOn, setStarts] = useState('');
  const [endsOn, setEnds] = useState('');
  const [rate, setRate] = useState('');
  const [weekend, setWeekend] = useState('');
  const save = () => run(() => hotelApi.saveSeason({ name, startsOn, endsOn, nightlyRate: Number(rate) || 0, weekendRate: weekend ? Number(weekend) : null }), { success: 'Сезон добавлен' }).then((r) => {
    if (!r) return;
    setName('');
    setRate('');
    seasons.refresh();
  });
  return (
    <Sheet title="Сезоны" onClose={onClose}>
      <div className="flex flex-col gap-3">
        {(seasons.data ?? []).filter((s) => s.isActive).map((s) => (
          <div key={s.id} className="flex items-start justify-between gap-2 text-[14px]">
            <div>
              <b>{s.name}</b>
              <div className="text-muted-foreground">{formatDate(s.startsOn)} — {formatDate(s.endsOn)} · {formatUZS(s.nightlyRate)}{s.weekendRate ? ` · пт–сб ${formatUZS(s.weekendRate)}` : ''}</div>
            </div>
            <Button size="sm" tone="ghost" disabled={pending} onClick={() => run(() => hotelApi.hideSeason(s.id), { success: 'Сезон снят' }).then(() => seasons.refresh())}>Снять</Button>
          </div>
        ))}
        <Field label="Название"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Новый год" /></Field>
        <Field label="С"><Input type="date" value={startsOn} onChange={(e) => setStarts(e.target.value)} /></Field>
        <Field label="По" hint="День включён"><Input type="date" value={endsOn} onChange={(e) => setEnds(e.target.value)} /></Field>
        <Field label="Цена ночи, сум"><Input value={rate} onChange={(e) => setRate(e.target.value.replace(/\D/g, ''))} inputMode="numeric" /></Field>
        <Field label="Выходные, сум" hint="Пусто — как будни сезона"><Input value={weekend} onChange={(e) => setWeekend(e.target.value.replace(/\D/g, ''))} inputMode="numeric" /></Field>
        <Button tone="primary" disabled={pending || !name.trim() || !startsOn || !endsOn || endsOn < startsOn} onClick={save}>Добавить сезон</Button>
      </div>
    </Sheet>
  );
}
