import { createSignal, For, Show } from 'solid-js';
import { addDays, formatDate, formatUZS } from '@/shared/format';
import { createLiveQuery } from '@/solid/shared/hooks';
import { Button, Field, Sheet, SheetActions, useAction, useTaps, useToast } from '@/solid/shared/ui';
import { Input } from '@/solid/components/ui/parts.solid';
import { cn } from '@/lib/utils';
import LoyaltyBlock from '@/core/loyalty/components/LoyaltyBlock.solid';
import { loyaltyBody } from '@/core/loyalty/loyalty.model';
import type { LoyaltyChoice } from '@/core/loyalty/loyalty.types';
import type { Room, Stay, StayCharge } from '../hotel.types';
import { rpc } from '@/shared/rpc';
import { productsList } from '@/core/bar/bar.data';

const digits = (v: string) => v.replace(/\D/g, '');
/** Поле принимает только цифры: показывает ровно то, что принято */
const onDigits = (set: (v: string) => void) => (e: InputEvent & { currentTarget: HTMLInputElement }) => {
  const v = digits(e.currentTarget.value);
  if (v !== e.currentTarget.value) e.currentTarget.value = v;
  set(v);
};
const text = (set: (v: string) => void) => (e: InputEvent & { currentTarget: HTMLInputElement }) => set(e.currentTarget.value);

export function NewRoom(props: { onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [name, setName] = createSignal('');
  const [floor, setFloor] = createSignal('');
  const [beds, setBeds] = createSignal('1');
  const [rate, setRate] = createSignal('');
  const [weekend, setWeekend] = createSignal('');
  // Ошибка сервера — окно остаётся открытым с введённым
  const save = () =>
    run(() => rpc.hotel.rooms.create({ name: name(), floor: floor(), beds: Number(beds()) || 1, nightlyRate: Number(rate()) || 0, weekendRate: weekend() ? Number(weekend()) : null }), { success: 'Номер добавлен' }).then(
      (r) => r && props.onDone(),
    );
  return (
    <Sheet title="Новый номер" onClose={props.onClose} footer={<SheetActions onCancel={props.onClose} primaryText="Сохранить" onPrimary={save} loading={pending()} disabled={!name().trim()} />}>
      <div class="flex flex-col gap-3">
        <Field label="Номер">
          <Input value={name()} onInput={text(setName)} placeholder="204" />
        </Field>
        <Field label="Этаж">
          <Input value={floor()} onInput={text(setFloor)} />
        </Field>
        <Field label="Кроватей">
          <Input value={beds()} onInput={text(setBeds)} inputMode="numeric" />
        </Field>
        <Field label="Цена ночи, сум">
          <Input value={rate()} onInput={onDigits(setRate)} inputMode="numeric" />
        </Field>
        <Field label="Выходные, сум" hint="Пятница и суббота. Пусто — как в будни">
          <Input value={weekend()} onInput={onDigits(setWeekend)} inputMode="numeric" />
        </Field>
      </div>
    </Sheet>
  );
}

export function NewStay(props: { room: Room; today: string; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [guestName, setGuestName] = createSignal('');
  const [phone, setPhone] = createSignal('');
  const [passport, setPassport] = createSignal('');
  const [arrivesOn, setArrives] = createSignal(props.today);
  // Чаще всего — на одну ночь; сдвинули заезд позже выезда — выезд идёт следом, и кнопка не гаснет молча
  const [departsOn, setDeparts] = createSignal(addDays(props.today, 1));
  const setArrival = (d: string) => {
    setArrives(d);
    if (d && departsOn() <= d) setDeparts(addDays(d, 1));
  };
  const [checkIn, setCheckIn] = createSignal(props.room.status === 'free');
  const save = () =>
    run(() => rpc.hotel.stays.create({ roomId: props.room.id, guestName: guestName(), phone: phone(), passport: passport(), arrivesOn: arrivesOn(), departsOn: departsOn(), checkIn: checkIn() }), {
      success: checkIn() ? 'Гость заселён' : 'Бронь создана',
    }).then((r) => r && props.onDone());
  return (
    <Sheet
      title={`Номер ${props.room.name}`}
      onClose={props.onClose}
      footer={<SheetActions onCancel={props.onClose} primaryText={checkIn() ? 'Заселить' : 'Забронировать'} onPrimary={save} loading={pending()} disabled={!arrivesOn() || !departsOn() || departsOn() <= arrivesOn()} />}
    >
      <div class="flex flex-col gap-3">
        <Field label="Гость">
          <Input value={guestName()} onInput={text(setGuestName)} />
        </Field>
        <Field label="Телефон">
          <Input value={phone()} onInput={text(setPhone)} />
        </Field>
        <Field label="Паспорт" hint="Серия и номер. Можно не заполнять">
          <Input value={passport()} onInput={text(setPassport)} maxLength={20} />
        </Field>
        <Field label="Заезд">
          <Input type="date" value={arrivesOn()} onInput={text(setArrival)} />
        </Field>
        <Field label="Выезд" error={departsOn() > arrivesOn() ? undefined : 'Выезд — позже заезда, хотя бы на день'}>
          <Input type="date" value={departsOn()} onInput={text(setDeparts)} />
        </Field>
        <Show when={props.room.status !== 'occupied'}>
          <label class="flex items-center gap-2 text-[14px]">
            <input type="checkbox" checked={checkIn()} onChange={(e) => setCheckIn(e.currentTarget.checked)} />
            Заселить сейчас
          </label>
        </Show>
      </div>
    </Sheet>
  );
}

/** Несколько свободных номеров на одного гостя и одни даты */
export function GroupStay(props: { rooms: Room[]; today: string; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const free = () => props.rooms.filter((r) => r.status === 'free');
  const [picked, setPicked] = createSignal<number[]>([]);
  const [guestName, setGuestName] = createSignal('');
  const [phone, setPhone] = createSignal('');
  const [passport, setPassport] = createSignal('');
  const [arrivesOn, setArrives] = createSignal(props.today);
  // Чаще всего — на одну ночь; сдвинули заезд позже выезда — выезд идёт следом, и кнопка не гаснет молча
  const [departsOn, setDeparts] = createSignal(addDays(props.today, 1));
  const setArrival = (d: string) => {
    setArrives(d);
    if (d && departsOn() <= d) setDeparts(addDays(d, 1));
  };
  const [checkIn, setCheckIn] = createSignal(true);
  const toggle = (id: number) => setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const save = () =>
    run(() => rpc.hotel.stays.createGroup({ roomIds: picked(), guestName: guestName(), phone: phone(), passport: passport(), arrivesOn: arrivesOn(), departsOn: departsOn(), checkIn: checkIn() }), {
      success: checkIn() ? 'Группа заселена' : 'Группа забронирована',
    }).then((r) => r && props.onDone());
  return (
    <Sheet
      title="Группа"
      onClose={props.onClose}
      footer={
        <SheetActions
          onCancel={props.onClose}
          primaryText={checkIn() ? 'Заселить' : 'Забронировать'}
          onPrimary={save}
          loading={pending()}
          disabled={picked().length < 2 || !arrivesOn() || !departsOn() || departsOn() <= arrivesOn()}
        />
      }
    >
      <div class="flex flex-col gap-3">
        <Field label="Номера" hint="Минимум два свободных">
          <div class="flex flex-col gap-1.5">
            <For each={free()}>
              {(r) => (
                <label class="flex items-center gap-2 text-[14px]">
                  <input type="checkbox" checked={picked().includes(r.id)} onChange={() => toggle(r.id)} />
                  {r.name}
                  {r.floor ? ` · ${r.floor}` : ''}
                </label>
              )}
            </For>
            <Show when={free().length < 2}>
              <span class="text-[13px] text-muted-foreground">Свободных номеров меньше двух.</span>
            </Show>
          </div>
        </Field>
        <Field label="Гость">
          <Input value={guestName()} onInput={text(setGuestName)} />
        </Field>
        <Field label="Телефон">
          <Input value={phone()} onInput={text(setPhone)} />
        </Field>
        <Field label="Паспорт">
          <Input value={passport()} onInput={text(setPassport)} maxLength={20} />
        </Field>
        <Field label="Заезд">
          <Input type="date" value={arrivesOn()} onInput={text(setArrival)} />
        </Field>
        <Field label="Выезд" error={departsOn() > arrivesOn() ? undefined : 'Выезд — позже заезда, хотя бы на день'}>
          <Input type="date" value={departsOn()} onInput={text(setDeparts)} />
        </Field>
        <label class="flex items-center gap-2 text-[14px]">
          <input type="checkbox" checked={checkIn()} onChange={(e) => setCheckIn(e.currentTarget.checked)} />
          Заселить сейчас
        </label>
      </div>
    </Sheet>
  );
}

export function Prepay(props: { stay: Stay; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [amount, setAmount] = createSignal(String(Math.min(props.stay.due, props.stay.nightlyRate) || props.stay.due));
  const pay = (method: 'cash' | 'card') => run(() => rpc.hotel.stays.prepay({ id: props.stay.id, method, amount: Number(amount()) || 0 }), { success: 'Предоплата принята' }).then((r) => r && props.onDone());
  return (
    <Sheet title="Предоплата" onClose={props.onClose}>
      <div class="flex flex-col gap-3">
        <Field label="Сумма, сум" hint={`Осталось ${formatUZS(props.stay.due)}`}>
          <Input value={amount()} onInput={onDigits(setAmount)} inputMode="numeric" />
        </Field>
        <div class="flex gap-2">
          <Button tone="primary" disabled={pending()} onClick={() => void pay('cash')}>
            Наличные
          </Button>
          <Button disabled={pending()} onClick={() => void pay('card')}>
            Карта
          </Button>
        </div>
      </div>
    </Sheet>
  );
}

/** Мини-бар и услуги на номер. Живые данные: запись с другого устройства видна сразу (тема hotel) */
export function Minibar(props: { stayId: number; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const products = createLiveQuery(productsList);
  const charges = createLiveQuery({ fetch: () => rpc.hotel.stays.charges({ id: props.stayId }), topics: ['hotel'] });
  const [q, setQ] = createSignal('');
  const [changed, setChanged] = createSignal(false);
  const found = () =>
    (products.data() ?? []).filter((p) => p.isActive && p.forSale !== false && !p.byWeight && p.name.toLowerCase().includes(q().trim().toLowerCase())).slice(0, 8);
  const taps = useTaps();
  const toast = useToast();
  const add = (productId: number) =>
    taps.tap(String(productId), 1, (n) => rpc.hotel.stays.addCharge({ id: props.stayId, productId, qty: Math.min(99, n) }), () => {
      setChanged(true);
      toast.success('Записано на номер');
      void charges.refresh();
    });
  const remove = (c: StayCharge) =>
    run(() => rpc.hotel.stays.removeCharge({ id: props.stayId, chargeId: c.id }), { success: `«${c.name}» убран из счёта` }).then((r) => {
      if (r) {
        setChanged(true);
        void charges.refresh();
      }
    });
  const close = async () => {
    await taps.settled();
    if (changed()) props.onDone();
    else props.onClose();
  };
  const list = () => charges.data() ?? [];
  const total = () => list().reduce((s, c) => s + c.price * c.qty, 0);
  return (
    <Sheet title="Мини-бар и услуги" onClose={close}>
      <Show when={list().length > 0}>
        <div class="flex flex-col gap-1.5">
          <div class="flex items-baseline justify-between text-[13px] text-muted-foreground">
            <span>Уже в счёте</span>
            <b class="tabular-nums text-foreground">{formatUZS(total())}</b>
          </div>
          <For each={list()}>
            {(c) => (
              <div class="flex items-center gap-2 rounded-md border border-border px-3 py-1.5">
                <span class="min-w-0 flex-1 truncate">
                  {c.name}
                  {c.qty > 1 ? ` × ${c.qty}` : ''}
                </span>
                <b class="tabular-nums">{formatUZS(c.price * c.qty)}</b>
                <Button size="sm" tone="ghost" icon="trash" disabled={pending()} onClick={() => void remove(c)} aria-label={`Убрать ${c.name}`} title="Убрать из счёта" />
              </div>
            )}
          </For>
        </div>
      </Show>
      <Field label="Добавить из каталога">
        <Input value={q()} placeholder="Название" onInput={text(setQ)} />
      </Field>
      <div class="flex flex-col gap-2">
        <For each={found()}>
          {(p) => (
            <button type="button" class="flex justify-between gap-2 rounded-md border border-border px-3 py-2 text-left" onClick={() => add(p.id)}>
              <span>
                {p.name}
                <Show when={taps.waiting(String(p.id)) > 0}>
                  <b class="ml-1.5 text-primary tabular-nums">+{taps.waiting(String(p.id))}</b>
                </Show>
              </span>
              <b class="tabular-nums">{formatUZS(p.price)}</b>
            </button>
          )}
        </For>
      </div>
    </Sheet>
  );
}

/** Выезд: счёт по сегодняшнюю дату, к оплате или возврат лишней предоплаты */
export function Checkout(props: { stay: Stay; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const stay = props.stay;
  const c = stay.checkout;
  const early = c.nights !== stay.nights;
  // Бонусы гостя — на остаток к оплате (предоплату на баллы не меняем)
  const [loyalty, setLoyalty] = createSignal<LoyaltyChoice>({ customerId: null, redeem: 0 });
  const redeem = () => Math.min(loyalty().redeem, c.due);
  const due = () => c.due - redeem();
  const pay = (method: 'cash' | 'card') =>
    run(() => rpc.hotel.stays.checkout({ id: stay.id, method, loyalty: loyaltyBody(loyalty().customerId ? { customerId: loyalty().customerId, redeem: redeem() } : null) }), {
      success: c.refund > 0 ? `Выезд оформлен. Верните гостю ${formatUZS(c.refund)} ${method === 'cash' ? 'наличными' : 'на карту'}` : 'Выезд оплачен',
    }).then((r) => r && props.onDone());
  const two = () => due() > 0 || c.refund > 0;
  return (
    <Sheet
      title={`Выезд · ${stay.guestName || stay.phone || 'гость'}`}
      onClose={props.onClose}
      locked={pending()}
      footer={
        <div class={cn('grid gap-2 [&>*]:min-w-0', two() ? 'grid-cols-2' : 'grid-cols-1')}>
          <Button tone="primary" icon="cash" loading={pending()} onClick={() => void pay('cash')}>
            {two() ? 'Наличными' : 'Оформить выезд'}
          </Button>
          <Show when={two()}>
            <Button icon="card" disabled={pending()} onClick={() => void pay('card')}>
              {c.refund > 0 ? 'На карту' : 'Картой'}
            </Button>
          </Show>
        </div>
      }
    >
      <dl class="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 text-[14px] [&_dd]:text-right [&_dd]:tabular-nums [&_dt]:text-muted-foreground">
        <dt>Ночей{early ? ` (бронь на ${stay.nights})` : ''}</dt>
        <dd>{c.nights}</dd>
        <dt>Проживание</dt>
        <dd>{formatUZS(c.amount)}</dd>
        <Show when={stay.extras > 0}>
          <dt>Мини-бар и услуги</dt>
          <dd>{formatUZS(stay.extras)}</dd>
        </Show>
        <Show when={stay.prepaid > 0}>
          <dt>Предоплата</dt>
          <dd>−{formatUZS(stay.prepaid)}</dd>
        </Show>
        <Show when={redeem() > 0}>
          <dt>Баллы гостя</dt>
          <dd class="text-money-in">−{formatUZS(redeem())}</dd>
        </Show>
        <dt class="font-bold text-foreground!">{c.refund > 0 ? 'Вернуть гостю' : 'К оплате'}</dt>
        <dd class={c.refund > 0 ? 'font-bold text-money-out' : 'font-bold'}>{formatUZS(c.refund > 0 ? c.refund : due())}</dd>
      </dl>
      <Show when={c.refund === 0}>
        <LoyaltyBlock customerId={stay.customerId ?? null} base={c.due} paidMoney={due() + stay.prepaid} value={loyalty()} onChange={setLoyalty} />
      </Show>
      <Show when={early}>
        <div class="text-[13px] text-muted-foreground">{stay.status === 'unpaid' ? 'Ночи считаются по день, когда гость уехал.' : 'Ночи считаются по сегодняшний день.'}</div>
      </Show>
    </Sheet>
  );
}

/** Отмена брони: внесённую предоплату возвращают или оставляют клубу — деньги не «повисают» */
export function CancelStay(props: { stay: Stay; canRefund: boolean; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const stay = props.stay;
  // Уехал, оплату отменили и брать её не будут: недоволен, договорились
  const gone = stay.status === 'unpaid';
  const cancel = (prepaid?: 'cash' | 'card' | 'keep') => run(() => rpc.hotel.stays.cancel({ id: stay.id, prepaid }), { success: gone ? 'Счёт списан' : 'Бронь отменена' }).then((r) => r && props.onDone());
  return (
    <Sheet
      title={gone ? 'Списать счёт уехавшего гостя?' : 'Отменить бронь?'}
      onClose={props.onClose}
      locked={pending()}
      footer={stay.prepaid > 0 ? undefined : <SheetActions onCancel={props.onClose} cancelText={gone ? 'Назад' : 'Не отменять'} primaryText={gone ? 'Списать счёт' : 'Отменить бронь'} tone="danger" onPrimary={() => void cancel()} loading={pending()} />}
    >
      <div class="text-[14px]">
        {stay.guestName || stay.phone || 'Гость'} · {formatDate(stay.arrivesOn)} — {formatDate(stay.departsOn)}
      </div>
      <Show when={gone}>
        <div class="text-[14px] text-muted-foreground">Денег за проживание не будет, в выручку оно не войдёт. Товары мини-бара, если их выпили, спишите на складе.</div>
      </Show>
      <Show when={stay.prepaid > 0}>
        <div class="text-[14px] text-muted-foreground">
          {gone ? 'По счёту' : 'По брони'} внесена предоплата <b class="text-foreground tabular-nums">{formatUZS(stay.prepaid)}</b>. Что с ней сделать?
        </div>
        <div class="flex flex-col gap-2">
          <Show when={props.canRefund}>
            <Button tone="danger" icon="cash" disabled={pending()} onClick={() => void cancel('cash')}>
              Вернуть наличными из кассы
            </Button>
            <Button tone="secondary" icon="card" disabled={pending()} onClick={() => void cancel('card')}>
              Вернуть на карту
            </Button>
          </Show>
          <Button tone="secondary" disabled={pending()} onClick={() => void cancel('keep')}>
            Оставить клубу (без возврата)
          </Button>
          <Button tone="ghost" disabled={pending()} onClick={() => props.onClose()}>
            Не отменять
          </Button>
        </div>
      </Show>
    </Sheet>
  );
}

/** Сезон перекрывает цену номера на свои даты. Цена уже созданной брони не меняется */
export function SeasonsSheet(props: { onClose: () => void }) {
  const { run, pending } = useAction();
  const seasons = createLiveQuery({ fetch: () => rpc.hotel.seasons.list(), topics: ['hotel'] });
  const [name, setName] = createSignal('');
  const [startsOn, setStarts] = createSignal('');
  const [endsOn, setEnds] = createSignal('');
  const [rate, setRate] = createSignal('');
  const [weekend, setWeekend] = createSignal('');
  const save = () =>
    run(() => rpc.hotel.seasons.save({ name: name(), startsOn: startsOn(), endsOn: endsOn(), nightlyRate: Number(rate()) || 0, weekendRate: weekend() ? Number(weekend()) : null }), { success: 'Сезон добавлен' }).then((r) => {
      if (!r) return;
      setName('');
      setRate('');
      void seasons.refresh();
    });
  return (
    <Sheet title="Сезоны" onClose={props.onClose}>
      <div class="flex flex-col gap-3">
        <For each={(seasons.data() ?? []).filter((s) => s.isActive)}>
          {(s) => (
            <div class="flex items-start justify-between gap-2 text-[14px]">
              <div>
                <b>{s.name}</b>
                <div class="text-muted-foreground">
                  {formatDate(s.startsOn)} — {formatDate(s.endsOn)} · {formatUZS(s.nightlyRate)}
                  {s.weekendRate ? ` · пт–сб ${formatUZS(s.weekendRate)}` : ''}
                </div>
              </div>
              <Button size="sm" tone="ghost" disabled={pending()} onClick={() => void run(() => rpc.hotel.seasons.hide({ id: s.id }), { success: 'Сезон снят' }).then(() => seasons.refresh())}>
                Снять
              </Button>
            </div>
          )}
        </For>
        <Field label="Название">
          <Input value={name()} onInput={text(setName)} placeholder="Новый год" />
        </Field>
        <Field label="С">
          <Input type="date" value={startsOn()} onInput={text(setStarts)} />
        </Field>
        <Field label="По" hint="День включён">
          <Input type="date" value={endsOn()} onInput={text(setEnds)} />
        </Field>
        <Field label="Цена ночи, сум">
          <Input value={rate()} onInput={onDigits(setRate)} inputMode="numeric" />
        </Field>
        <Field label="Выходные, сум" hint="Пусто — как будни сезона">
          <Input value={weekend()} onInput={onDigits(setWeekend)} inputMode="numeric" />
        </Field>
        <Button tone="primary" disabled={pending() || !name().trim() || !startsOn() || !endsOn() || endsOn() < startsOn()} onClick={() => void save()}>
          Добавить сезон
        </Button>
      </div>
    </Sheet>
  );
}
