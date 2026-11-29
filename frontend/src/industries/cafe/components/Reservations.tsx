import { useState } from 'react';
import { addDays, formatTime, plural, todayISO } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import { Badge, Button, Chips, EmptyState, Field, Menu, NumberStepper, Sheet, SheetActions, Skeleton, cardItem, cardList, formRow, itemMain, itemSide, itemSub, itemTitle, useAction, useConfirm, useFormError } from '../../../shared/ui';
import { time as timeRule } from '../../../shared/validate';
import DatePicker from '../../../shared/DatePicker';
import TimePicker from '../../../shared/TimePicker';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { CustomerPicker, emptyCustomer, type CustomerValue } from '../../../core/customers';
import type { CafeTable, Reservation } from '../cafe.types';
import * as cafeApi from '../cafe.api';

const STATUS: Record<Reservation['status'], { label: string; tone: 'info' | 'success' | 'neutral' | 'warning' }> = {
  booked: { label: 'ждём', tone: 'info' },
  arrived: { label: 'пришли', tone: 'success' },
  cancelled: { label: 'отменена', tone: 'neutral' },
  no_show: { label: 'не пришли', tone: 'warning' },
};

/** Время по умолчанию: 19:00, а если вечер уже наступил — ближайшие полчаса */
function defaultTime(date: string): string {
  if (date !== todayISO()) return '19:00';
  const d = new Date(Date.now() + 30 * 60_000);
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0);
  // Перевалило за полночь — последние полчаса сегодняшнего дня
  if (d.getDate() !== new Date().getDate()) return '23:30';
  const t = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return t > '19:00' ? t : '19:00';
}

function localParts(iso: string) {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return { date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, time: `${p(d.getHours())}:${p(d.getMinutes())}` };
}

/** Новая бронь или изменение: гость, сколько человек, когда, на сколько, стол */
export function ReservationForm({ r, tables, date, defaultTableId, onClose, onDone }: { r: Reservation | null; tables: CafeTable[]; date: string; defaultTableId?: number | null; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const start = r ? localParts(r.startsAt) : { date, time: defaultTime(date) };
  const [guest, setGuest] = useState<CustomerValue>(r ? { customerId: r.customerId, customerName: r.customerName, phone: r.customerPhone } : emptyCustomer);
  const [guests, setGuests] = useState(String(r?.guests ?? 2));
  const [day, setDay] = useState(start.date);
  const [at, setAt] = useState(start.time);
  const [minutes, setMinutes] = useState(r?.minutes ?? 120);
  const [tableId, setTableId] = useState<number | null>(r ? r.tableId : (defaultTableId ?? null));
  const [note, setNote] = useState(r?.note ?? '');
  const form = useFormError([
    ['customerName', !guest.customerId && !guest.customerName.trim() && 'Укажите гостя'],
    ['startsAt', timeRule(at, 'Укажите время')],
  ]);
  const fit = tables.filter((t) => t.seats >= Number(guests || 1));
  async function submit() {
    if (!form.valid()) return;
    const body = {
      customerId: guest.customerId,
      customerName: guest.customerName.trim(),
      phone: guest.phone,
      guests: Math.max(1, Number(guests) || 1),
      startsAt: new Date(`${day}T${at}:00`).toISOString(),
      minutes,
      tableId,
      note: note.trim(),
    };
    const res = await run(() => cafeApi.saveReservation(r?.id ?? null, body), { success: r ? 'Бронь изменена' : 'Стол забронирован', onError: form.handle });
    if (res) onDone();
  }
  return (
    <Sheet title={r ? `Бронь — ${r.customerName}` : 'Новая бронь'} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText={r ? 'Сохранить' : 'Забронировать'} onPrimary={submit} loading={pending} />}>
      <CustomerPicker value={guest} onChange={setGuest} label="Гость" required error={form.of('customerName', 'customerId', 'phone')} />
      <div className={formRow}>
        <Field label="Дата">
          <DatePicker value={day} min={todayISO()} max={addDays(todayISO(), 90)} onChange={setDay} ariaLabel="Дата брони" />
        </Field>
        <Field label="Время *" error={form.of('startsAt')}>
          <TimePicker value={at} onChange={setAt} ariaLabel="Время брони" />
        </Field>
      </div>
      <div className={formRow}>
        <Field label="Гостей" error={form.of('guests')}>
          <NumberStepper value={guests} onChange={setGuests} min={1} max={100} label="Сколько гостей" />
        </Field>
        <Field label="На сколько">
          <Chips value={minutes} onChange={setMinutes} options={[{ value: 60, label: '1 ч' }, { value: 120, label: '2 ч' }, { value: 180, label: '3 ч' }, { value: 240, label: '4 ч' }]} />
        </Field>
      </div>
      <Field label="Стол" hint={tableId ? undefined : 'Можно назначить позже — до прихода гостей'} error={form.of('tableId')}>
        <NativeSelect value={tableId ?? ''} onChange={(e) => setTableId(e.target.value ? Number(e.target.value) : null)} aria-label="Стол">
          <option value="">Пока без стола</option>
          {(fit.length ? fit : tables).map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} · {t.seats} мест{t.zone ? ` · ${t.zone}` : ''}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Заметка">
        <Input type="text" value={note} maxLength={300} placeholder="День рождения, у окна, детский стул…" onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Sheet>
  );
}

/** Брони дня: кто, когда, за каким столом; «Пришли» открывает заказ */
export function ReservationsSheet({ tables, canWrite, onClose, onArrived }: { tables: CafeTable[]; canWrite: boolean; onClose: () => void; onArrived: (orderId: number) => void }) {
  const [date, setDate] = useState(todayISO());
  const list = usePolling(() => cafeApi.listReservations<Reservation[]>(date), 30_000, [date]);
  const [edit, setEdit] = useState<Reservation | 'new' | null>(null);
  const { run } = useAction();
  const confirm = useConfirm();
  const rows = list.data ?? [];
  const waiting = rows.filter((x) => x.status === 'booked');

  const arrive = async (r: Reservation) => {
    const res = await run(() => cafeApi.reservationAction<Reservation>(r.id, 'arrive'), { success: `${r.customerName}: заказ открыт` });
    if (res?.orderId) onArrived(res.orderId);
  };
  const cancel = async (r: Reservation) => {
    const ok = await confirm({ title: `Отменить бронь — ${r.customerName}?`, confirmText: 'Отменить бронь', danger: true, reason: { label: 'Причина', placeholder: 'Гость перенёс', required: true } });
    if (!ok.ok) return;
    if (await run(() => cafeApi.reservationAction(r.id, 'cancel', { reason: ok.reason }), { success: 'Бронь отменена' })) list.refresh();
  };
  const noShow = async (r: Reservation) => {
    if (await run(() => cafeApi.reservationAction(r.id, 'no-show'), { success: 'Отмечено: не пришли' })) list.refresh();
  };

  return (
    <>
      <Sheet title="Брони столов" onClose={onClose}>
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-[180px] flex-1">
            <DatePicker value={date} onChange={setDate} ariaLabel="День броней" />
          </div>
          {canWrite && (
            <Button tone="primary" icon="plus" onClick={() => setEdit('new')}>
              Бронь
            </Button>
          )}
        </div>
        {list.data && rows.length > 0 && (
          <div className="text-[13px] text-muted-foreground">
            {rows.length} {plural(rows.length, 'бронь', 'брони', 'броней')}
            {waiting.length ? ` · ждём ${waiting.length}` : ''} · гостей {rows.filter((x) => x.status !== 'cancelled').reduce((s, x) => s + x.guests, 0)}
          </div>
        )}
        {list.loading && !list.data ? (
          <Skeleton lines={3} />
        ) : rows.length === 0 ? (
          <EmptyState icon="calendar" title="Броней на этот день нет" text={canWrite ? 'Гость звонит — нажмите «Бронь»: имя, телефон, время и стол.' : undefined} />
        ) : (
          <div className={cardList}>
            {rows.map((r) => {
              const late = r.status === 'booked' && new Date(r.startsAt).getTime() < Date.now();
              return (
                <div key={r.id} {...cardItem()} style={{ opacity: r.status === 'cancelled' || r.status === 'no_show' ? 0.6 : 1 }}>
                  <div className={itemMain}>
                    <div className={itemTitle}>
                      {formatTime(r.startsAt)}–{formatTime(r.endsAt)} · {r.customerName}
                    </div>
                    <div className={itemSub}>
                      {r.guests} {plural(r.guests, 'гость', 'гостя', 'гостей')} · {r.tableName ?? 'стол не назначен'}
                      {r.customerPhone ? ` · ${r.customerPhone}` : ''}
                    </div>
                    {r.note && <div className={itemSub}>{r.note}</div>}
                    {r.status === 'cancelled' && r.cancelReason && <div className={itemSub}>Отмена: {r.cancelReason}</div>}
                  </div>
                  <div className={itemSide}>
                    {late ? <Badge tone="warning">опаздывают</Badge> : <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>}
                    {canWrite && r.status === 'booked' && (
                      <Button tone="success" size="sm" onClick={() => arrive(r)} disabled={!r.tableId} title={r.tableId ? undefined : 'Сначала назначьте стол'}>
                        Пришли
                      </Button>
                    )}
                  </div>
                  {canWrite && r.status === 'booked' && (
                    <Menu
                      label={r.customerName}
                      items={[
                        { label: 'Изменить', icon: 'edit', onClick: () => setEdit(r) },
                        ...(late ? [{ label: 'Не пришли', icon: 'alert' as const, onClick: () => noShow(r) }] : []),
                        { label: 'Отменить бронь', icon: 'trash', danger: true, onClick: () => cancel(r) },
                      ]}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Sheet>
      {edit && (
        <ReservationForm
          r={edit === 'new' ? null : edit}
          tables={tables}
          date={date}
          onClose={() => setEdit(null)}
          onDone={() => {
            setEdit(null);
            list.refresh();
          }}
        />
      )}
    </>
  );
}
