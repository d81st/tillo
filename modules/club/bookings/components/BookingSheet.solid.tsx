/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { addDays, formatDuration, todayISO } from '@/shared/format';
import { required, time as timeRule } from '@/shared/validate';
import type { Booking } from '@/shared/types';
import { emptyCustomer, type CustomerValue } from '@/core/customers/customers.value';
import CustomerPicker from '@/core/customers/components/CustomerPicker.solid';
import DatePicker from '@/solid/shared/DatePicker.solid';
import TimePicker from '@/solid/shared/TimePicker.solid';
import { Input, NativeSelect } from '@/solid/components/ui/parts.solid';
import { Chips, DurationStepper, Field, Sheet, SheetActions, formRow, useAction, useFormError } from '@/solid/shared/ui';
import type { BookingDay } from '../bookings.types';
import { rpc } from '@/shared/rpc';

const DURATIONS = [60, 120, 180, 240];
/** Значение чипа «Без лимита» */
const VIP = -1;

/** Ближайшие полчаса от текущего времени: «через сколько» бронь обычно и бывает */
function nextHalfHour(): string {
  const d = new Date(Date.now() + 30 * 60_000);
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
const pad = (n: number) => String(n).padStart(2, '0');
const localDate = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const localTime = (iso: string) => {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/**
 * Новая бронь или изменение ожидаемой (как BookingSheet.tsx): точка, дата и время, длительность, клиент. Поля заполняются
 * один раз — живые перемены на доске не стирают то, что сейчас вводят.
 */
export default function BookingSheet(props: {
  booking?: Booking;
  stations: BookingDay['stations'];
  daysAhead: number;
  defaultStationId?: number;
  defaultDate?: string;
  onClose: () => void;
  onDone: (b: Booking) => void;
}) {
  const booking = props.booking;
  const { run, pending } = useAction();
  const [stationId, setStationId] = createSignal<number | null>(booking?.stationId ?? props.defaultStationId ?? props.stations[0]?.id ?? null);
  const [date, setDate] = createSignal(booking ? localDate(booking.startsAt) : (props.defaultDate ?? todayISO()));
  const [time, setTime] = createSignal(booking ? localTime(booking.startsAt) : nextHalfHour());
  const [unlimited, setUnlimited] = createSignal(booking?.unlimited ?? false);
  const [minutes, setMinutes] = createSignal<number | null>(booking && !booking.unlimited ? booking.minutes : 120);
  const [customer, setCustomer] = createSignal<CustomerValue>(
    booking ? { customerId: booking.customerId ?? undefined, customerName: booking.customerName, phone: booking.customerPhone } : { ...emptyCustomer },
  );
  const [note, setNote] = createSignal(booking?.note ?? '');
  const lastDay = () => addDays(todayISO(), props.daysAhead);

  const form = useFormError(() => {
    const d = date();
    const c = customer();
    const m = minutes();
    return [
      ['stationId', !stationId() && 'Выберите точку'],
      ['date', !d ? 'Укажите дату' : d < todayISO() ? 'Дата уже прошла' : d > lastDay() && `Бронировать можно не дальше чем на ${props.daysAhead} дн. вперёд`],
      ['startsAt', timeRule(time(), 'Укажите время начала') || (d === todayISO() && new Date(`${d}T${time()}:00`).getTime() < Date.now() - 5 * 60_000 && 'Это время уже прошло')],
      ['minutes', !unlimited() && (m === null || m < 30 || m > 720) && 'Длительность — от 30 минут до 12 часов'],
      ['customerName', !c.customerId && (required(c.customerName, 'Выберите клиента или впишите имя') || (c.customerName.trim().length < 2 && 'Имя — минимум 2 буквы'))],
    ] as const;
  });

  async function submit() {
    // Точку и длительность проверила форма — здесь только сказать это типам (null на сервер не уходит)
    const st = stationId();
    const m = minutes();
    if (!form.valid() || !st) return;
    const c = customer();
    // Дата и время — как на часах телефона; на сервер — точный момент (так же время и показывается)
    const body = {
      stationId: st,
      startsAt: new Date(`${date()}T${time()}:00`).toISOString(),
      minutes: unlimited() || m === null ? undefined : m,
      unlimited: unlimited(),
      customerId: c.customerId,
      customerName: c.customerId ? undefined : c.customerName.trim(),
      phone: c.customerId ? undefined : c.phone || undefined,
      note: note().trim(),
    };
    const r = await run(() => rpc.club.bookings.save({ ...body, id: booking?.id }), { success: booking ? 'Бронь изменена' : 'Бронь записана', onError: form.handle });
    if (r) props.onDone(r);
  }

  const durationChip = () => (unlimited() ? VIP : DURATIONS.includes(minutes() ?? 0) ? minutes() : null);

  return (
    <Sheet
      title={booking ? 'Изменить бронь' : 'Новая бронь'}
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onClose} primaryText={booking ? 'Сохранить' : 'Забронировать'} onPrimary={submit} loading={pending()} />}
    >
      <Field label="Точка *" error={form.of('stationId')}>
        <NativeSelect value={stationId() ?? ''} onChange={(e) => setStationId(Number(e.currentTarget.value) || null)}>
          <For each={props.stations}>
            {(s) => (
              <option value={s.id}>
                {s.zone ? `${s.zone} · ` : ''}
                {s.name}
              </option>
            )}
          </For>
        </NativeSelect>
      </Field>
      <div class={formRow}>
        <Field label="Дата *" error={form.of('date')}>
          <DatePicker value={date()} min={todayISO()} max={lastDay()} onChange={setDate} ariaLabel="Дата брони" invalid={!!form.of('date')} />
        </Field>
        <Field label="Начало *" error={form.of('startsAt', 'time')}>
          <TimePicker value={time()} onChange={setTime} />
        </Field>
      </div>
      <Chips
        options={[
          { value: todayISO(), label: 'Сегодня' },
          { value: addDays(todayISO(), 1), label: 'Завтра' },
        ]}
        value={date()}
        onChange={setDate}
      />
      <Field
        label="Сколько будет играть *"
        error={form.of('minutes')}
        hint={unlimited() ? 'Стол держится до закрытия клуба, клиент платит по факту — сколько сыграет' : 'Кнопками «−» и «+» — шаг 30 минут'}
      >
        <Chips
          options={[...DURATIONS.map((m) => ({ value: m, label: formatDuration(m) })), { value: VIP, label: 'Без лимита (VIP)' }]}
          value={durationChip()}
          onChange={(v) => {
            if (v === VIP) setUnlimited(true);
            else {
              setUnlimited(false);
              setMinutes(v);
            }
          }}
        />
        <Show when={!unlimited()}>
          <div style={{ 'margin-top': '8px' }}>
            <DurationStepper value={minutes()} onChange={setMinutes} min={30} max={720} step={30} />
          </div>
        </Show>
      </Field>
      <CustomerPicker value={customer()} onChange={setCustomer} required error={form.of('customerName', 'customerId')} phoneError={form.of('phone')} />
      <Field label="Комментарий">
        <Input type="text" value={note()} maxLength={300} placeholder="Например: день рождения, 6 человек" onInput={(e) => setNote(e.currentTarget.value)} />
      </Field>
    </Sheet>
  );
}
