import { useState } from 'react';
import { addDays, formatDuration, todayISO } from '../../../../shared/format';
import { Chips, DurationStepper, Field, Sheet, SheetActions, formRow, useAction, useFormError } from '../../../../shared/ui';
import { required, time as timeRule } from '../../../../shared/validate';
import type { Booking } from '../../../../shared/types';
import type { BookingDay } from '../bookings.types';
import { CustomerPicker, emptyCustomer, type CustomerValue } from '../../../../core/customers';
import DatePicker from '../../../../shared/DatePicker';
import { NativeSelect } from '@/components/ui/native-select';
import { Input } from '@/components/ui/input';
import TimePicker from '../../../../shared/TimePicker';
import * as bookingsApi from '../bookings.api';

const DURATIONS = [60, 120, 180, 240];
/** Значение чипа «Без лимита» */
const VIP = -1;

/** Ближайшие полчаса от текущего времени: «через сколько» бронь обычно и бывает */
function nextHalfHour(): string {
  const d = new Date(Date.now() + 30 * 60_000);
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function localDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function localTime(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Новая бронь или изменение ожидаемой: точка, дата и время, длительность, клиент */
export default function BookingSheet({
  booking,
  stations,
  daysAhead,
  defaultStationId,
  defaultDate,
  onClose,
  onDone,
}: {
  booking?: Booking;
  stations: BookingDay['stations'];
  daysAhead: number;
  defaultStationId?: number;
  defaultDate?: string;
  onClose: () => void;
  onDone: (b: Booking) => void;
}) {
  const { run, pending } = useAction();
  const [stationId, setStationId] = useState<number | null>(booking?.stationId ?? defaultStationId ?? stations[0]?.id ?? null);
  const [date, setDate] = useState(booking ? localDate(booking.startsAt) : defaultDate ?? todayISO());
  const [time, setTime] = useState(booking ? localTime(booking.startsAt) : nextHalfHour());
  const [unlimited, setUnlimited] = useState(booking?.unlimited ?? false);
  const [minutes, setMinutes] = useState<number | null>(booking && !booking.unlimited ? booking.minutes : 120);
  const [customer, setCustomer] = useState<CustomerValue>(
    booking ? { customerId: booking.customerId ?? undefined, customerName: booking.customerName, phone: booking.customerPhone } : { ...emptyCustomer },
  );
  const [note, setNote] = useState(booking?.note ?? '');
  const lastDay = addDays(todayISO(), daysAhead);

  const form = useFormError([
    ['stationId', !stationId && 'Выберите точку'],
    ['date', !date ? 'Укажите дату' : date < todayISO() ? 'Дата уже прошла' : date > lastDay && `Бронировать можно не дальше чем на ${daysAhead} дн. вперёд`],
    ['startsAt', timeRule(time, 'Укажите время начала') || (date === todayISO() && new Date(`${date}T${time}:00`).getTime() < Date.now() - 5 * 60_000 && 'Это время уже прошло')],
    ['minutes', !unlimited && (minutes === null || minutes < 30 || minutes > 720) && 'Длительность — от 30 минут до 12 часов'],
    ['customerName', !customer.customerId && (required(customer.customerName, 'Выберите клиента или впишите имя') || (customer.customerName.trim().length < 2 && 'Имя — минимум 2 буквы'))],
  ]);

  async function submit() {
    if (!form.valid()) return;
    // Дата и время — как на часах телефона; на сервер — точный момент (так же время и показывается)
    const body = {
      stationId,
      startsAt: new Date(`${date}T${time}:00`).toISOString(),
      minutes: unlimited ? undefined : minutes,
      unlimited,
      customerId: customer.customerId,
      customerName: customer.customerId ? undefined : customer.customerName.trim(),
      phone: customer.customerId ? undefined : customer.phone || undefined,
      note: note.trim(),
    };
    const r = await run(
      () => bookingsApi.saveBooking<Booking>(booking?.id, body),
      { success: booking ? 'Бронь изменена' : 'Бронь записана', onError: form.handle },
    );
    if (r) onDone(r);
  }

  const durationChip = unlimited ? VIP : DURATIONS.includes(minutes ?? 0) ? minutes : null;

  return (
    <Sheet
      title={booking ? 'Изменить бронь' : 'Новая бронь'}
      onClose={onClose}
      locked={pending}
      footer={<SheetActions onCancel={onClose} primaryText={booking ? 'Сохранить' : 'Забронировать'} onPrimary={submit} loading={pending} />}
    >
      <Field label="Точка *" error={form.of('stationId')}>
        <NativeSelect value={stationId ?? ''} onChange={(e) => setStationId(Number(e.target.value) || null)}>
          {stations.map((s) => (
            <option key={s.id} value={s.id}>
              {s.zone ? `${s.zone} · ` : ''}
              {s.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <div className={formRow}>
        <Field label="Дата *" error={form.of('date')}>
          <DatePicker value={date} min={todayISO()} max={lastDay} onChange={setDate} ariaLabel="Дата брони" invalid={!!form.of('date')} />
        </Field>
        <Field label="Начало *" error={form.of('startsAt', 'time')}>
          <TimePicker value={time} onChange={setTime} />
        </Field>
      </div>
      <Chips
        options={[
          { value: todayISO(), label: 'Сегодня' },
          { value: addDays(todayISO(), 1), label: 'Завтра' },
        ]}
        value={date}
        onChange={setDate}
      />
      <Field
        label="Сколько будет играть *"
        error={form.of('minutes')}
        hint={unlimited ? 'Стол держится до закрытия клуба, клиент платит по факту — сколько сыграет' : 'Кнопками «−» и «+» — шаг 30 минут'}
      >
        <Chips
          options={[...DURATIONS.map((m) => ({ value: m, label: formatDuration(m) })), { value: VIP, label: 'Без лимита (VIP)' }]}
          value={durationChip}
          onChange={(v) => {
            if (v === VIP) setUnlimited(true);
            else {
              setUnlimited(false);
              setMinutes(v);
            }
          }}
        />
        {!unlimited && (
          <div style={{ marginTop: 8 }}>
            <DurationStepper value={minutes} onChange={setMinutes} min={30} max={720} step={30} />
          </div>
        )}
      </Field>
      <CustomerPicker value={customer} onChange={setCustomer} required error={form.of('customerName', 'customerId')} phoneError={form.of('phone')} />
      <Field label="Комментарий">
        <Input type="text" value={note} maxLength={300} placeholder="Например: день рождения, 6 человек" onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Sheet>
  );
}
