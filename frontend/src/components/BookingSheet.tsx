import { useState } from 'react';
import { api } from '../shared/api';
import { addDays, formatDuration, todayISO } from '../shared/format';
import { Chips, Field, Sheet, SheetActions, useAction, useFormError } from '../shared/ui';
import { intRange, required, time as timeRule } from '../shared/validate';
import type { Booking, BookingDay } from '../shared/types';
import CustomerPicker, { emptyCustomer, type CustomerValue } from './CustomerPicker';

const DURATIONS = [60, 120, 180, 240];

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
  const [minutes, setMinutes] = useState(String(booking?.minutes ?? 120));
  const [customer, setCustomer] = useState<CustomerValue>(
    booking ? { customerId: booking.customerId, customerName: booking.customerName, phone: booking.customerPhone } : { ...emptyCustomer },
  );
  const [note, setNote] = useState(booking?.note ?? '');
  const lastDay = addDays(todayISO(), daysAhead);

  const form = useFormError([
    ['stationId', !stationId && 'Выберите точку'],
    ['date', !date ? 'Укажите дату' : date < todayISO() ? 'Дата уже прошла' : date > lastDay && `Бронировать можно не дальше чем на ${daysAhead} дн. вперёд`],
    ['startsAt', timeRule(time, 'Укажите время начала') || (date === todayISO() && new Date(`${date}T${time}:00`).getTime() < Date.now() - 5 * 60_000 && 'Это время уже прошло')],
    ['minutes', intRange(minutes, 15, 720, 'Длительность — от 15 минут до 12 часов')],
    ['customerName', !customer.customerId && (required(customer.customerName, 'Выберите клиента или впишите имя') || (customer.customerName.trim().length < 2 && 'Имя — минимум 2 буквы'))],
  ]);

  async function submit() {
    if (!form.valid()) return;
    // Дата и время — как на часах телефона; на сервер — точный момент (так же время и показывается)
    const body = {
      stationId,
      startsAt: new Date(`${date}T${time}:00`).toISOString(),
      minutes: Number(minutes),
      customerId: customer.customerId,
      customerName: customer.customerId ? undefined : customer.customerName.trim(),
      phone: customer.customerId ? undefined : customer.phone || undefined,
      note: note.trim(),
    };
    const r = await run(
      () => api<Booking>(booking ? `/api/bookings/${booking.id}` : '/api/bookings', { method: booking ? 'PUT' : 'POST', body }),
      { success: booking ? 'Бронь изменена' : 'Бронь записана', onError: form.handle },
    );
    if (r) onDone(r);
  }

  const durationChip = DURATIONS.includes(Number(minutes)) ? Number(minutes) : -1;

  return (
    <Sheet
      title={booking ? 'Изменить бронь' : 'Новая бронь'}
      onClose={onClose}
      locked={pending}
      footer={<SheetActions onCancel={onClose} primaryText={booking ? 'Сохранить' : 'Забронировать'} onPrimary={submit} loading={pending} />}
    >
      <Field label="Точка *" error={form.of('stationId')}>
        <select value={stationId ?? ''} onChange={(e) => setStationId(Number(e.target.value) || null)}>
          {stations.map((s) => (
            <option key={s.id} value={s.id}>
              {s.zone ? `${s.zone} · ` : ''}
              {s.name}
            </option>
          ))}
        </select>
      </Field>
      <div className="form-row">
        <Field label="Дата *" error={form.of('date')}>
          <input type="date" value={date} min={todayISO()} max={lastDay} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Начало *" error={form.of('startsAt', 'time')}>
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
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
      <Field label="Длительность *" error={form.of('minutes')}>
        <Chips
          options={[...DURATIONS.map((m) => ({ value: m, label: formatDuration(m) })), { value: -1, label: 'Своё' }]}
          value={durationChip}
          onChange={(v) => setMinutes(v === -1 ? (DURATIONS.includes(Number(minutes)) ? '' : minutes) : String(v))}
        />
        {durationChip === -1 && (
          <input type="number" inputMode="numeric" min={15} max={720} placeholder="Минут" value={minutes} onChange={(e) => setMinutes(e.target.value)} style={{ marginTop: 8 }} />
        )}
      </Field>
      <CustomerPicker value={customer} onChange={setCustomer} required error={form.of('customerName', 'customerId')} phoneError={form.of('phone')} />
      <Field label="Комментарий">
        <input type="text" value={note} maxLength={300} placeholder="Например: день рождения, 6 человек" onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Sheet>
  );
}
