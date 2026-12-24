import { createSignal, For, Show } from 'solid-js';
import { addDays, formatTime, plural, todayISO } from '@/shared/format';
import { time as timeRule } from '@/shared/validate';
import { emptyCustomer, type CustomerValue } from '@/core/customers/customers.value';
import CustomerPicker from '@/core/customers/components/CustomerPicker.solid';
import DatePicker from '@/solid/shared/DatePicker.solid';
import TimePicker from '@/solid/shared/TimePicker.solid';
import { createLiveQuery, createNow } from '@/solid/shared/hooks';
import { Input, NativeSelect } from '@/solid/components/ui/parts.solid';
import { Busy, Badge, Button, Chips, EmptyState, Field, Menu, NumberStepper, Sheet, SheetActions, Skeleton, cardItem, cardList, formRow, itemMain, itemSide, itemSub, itemTitle, useAction, useConfirm, useFormError } from '@/solid/shared/ui';
import type { CafeTable, Reservation } from '../cafe.types';
import { rpc } from '@/shared/rpc';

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

/** Новая бронь или изменение (как ReservationForm в Reservations.tsx): гость, сколько человек, когда, на сколько, стол */
function ReservationForm(props: { r: Reservation | null; tables: CafeTable[]; date: string; defaultTableId?: number | null; onClose: () => void; onDone: () => void }) {
  const r = props.r;
  const { run, pending } = useAction();
  const start = r ? localParts(r.startsAt) : { date: props.date, time: defaultTime(props.date) };
  const [guest, setGuest] = createSignal<CustomerValue>(r ? { customerId: r.customerId, customerName: r.customerName, phone: r.customerPhone } : emptyCustomer);
  const [guests, setGuests] = createSignal(String(r?.guests ?? 2));
  const [day, setDay] = createSignal(start.date);
  const [at, setAt] = createSignal(start.time);
  const [minutes, setMinutes] = createSignal(r?.minutes ?? 120);
  const [tableId, setTableId] = createSignal<number | null>(r ? r.tableId : (props.defaultTableId ?? null));
  const [note, setNote] = createSignal(r?.note ?? '');
  const form = useFormError(() => [
    ['customerName', !guest().customerId && !guest().customerName.trim() && 'Укажите гостя'],
    ['startsAt', timeRule(at(), 'Укажите время')],
  ]);
  const fit = () => props.tables.filter((t) => t.seats >= Number(guests() || 1));
  async function submit() {
    if (!form.valid()) return;
    const g = guest();
    const body = {
      customerId: g.customerId,
      customerName: g.customerName.trim(),
      phone: g.phone,
      guests: Math.max(1, Number(guests()) || 1),
      startsAt: new Date(`${day()}T${at()}:00`).toISOString(),
      minutes: minutes(),
      tableId: tableId(),
      note: note().trim(),
    };
    const res = await run(() => rpc.cafe.reservations.save({ ...body, id: r?.id }), { success: r ? 'Бронь изменена' : 'Стол забронирован', onError: form.handle });
    if (res) props.onDone();
  }
  return (
    <Sheet
      title={r ? `Бронь — ${r.customerName}` : 'Новая бронь'}
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onClose} primaryText={r ? 'Сохранить' : 'Забронировать'} onPrimary={submit} loading={pending()} />}
    >
      <CustomerPicker value={guest()} onChange={setGuest} label="Гость" required error={form.of('customerName', 'customerId', 'phone')} />
      <div class={formRow}>
        <Field label="Дата">
          <DatePicker value={day()} min={todayISO()} max={addDays(todayISO(), 90)} onChange={setDay} ariaLabel="Дата брони" />
        </Field>
        <Field label="Время *" error={form.of('startsAt')}>
          <TimePicker value={at()} onChange={setAt} ariaLabel="Время брони" />
        </Field>
      </div>
      <div class={formRow}>
        <Field label="Гостей" error={form.of('guests')}>
          <NumberStepper value={guests()} onChange={setGuests} min={1} max={100} label="Сколько гостей" />
        </Field>
        <Field label="На сколько">
          <Chips
            value={minutes()}
            onChange={setMinutes}
            options={[
              { value: 60, label: '1 ч' },
              { value: 120, label: '2 ч' },
              { value: 180, label: '3 ч' },
              { value: 240, label: '4 ч' },
            ]}
          />
        </Field>
      </div>
      <Field label="Стол" hint={tableId() ? undefined : 'Можно назначить позже — до прихода гостей'} error={form.of('tableId')}>
        <NativeSelect value={tableId() ?? ''} onChange={(e) => setTableId(e.currentTarget.value ? Number(e.currentTarget.value) : null)} aria-label="Стол">
          <option value="">Пока без стола</option>
          <For each={fit().length ? fit() : props.tables}>
            {(t) => (
              <option value={t.id}>
                {t.name} · {t.seats} {plural(t.seats, 'место', 'места', 'мест')}{t.zone ? ` · ${t.zone}` : ''}
              </option>
            )}
          </For>
        </NativeSelect>
      </Field>
      <Field label="Заметка">
        <Input type="text" value={note()} maxLength={300} placeholder="День рождения, у окна, детский стул…" onInput={(e) => setNote(e.currentTarget.value)} />
      </Field>
    </Sheet>
  );
}

/**
 * Брони дня (как ReservationsSheet в Reservations.tsx): кто, когда, за каким столом; «Пришли» открывает заказ.
 * Живые данные (тема cafe): бронь, записанная другим сотрудником, видна сразу; «опаздывают» — по часам на экране.
 */
export function ReservationsSheet(props: { tables: CafeTable[]; canWrite: boolean; onClose: () => void; onArrived: (orderId: number) => void }) {
  const [date, setDate] = createSignal(todayISO());
  const list = createLiveQuery({ source: date, fetch: (d) => rpc.cafe.reservations.day({ date: d }), topics: ['cafe'], pollMs: 30_000 });
  const now = createNow(30_000);
  const [edit, setEdit] = createSignal<Reservation | 'new' | null>(null);
  const { run } = useAction();
  const confirm = useConfirm();
  const rows = () => list.data() ?? [];
  const waiting = () => rows().filter((x) => x.status === 'booked');

  const arrive = async (r: Reservation) => {
    const res = await run(() => rpc.cafe.reservations.arrive({ id: r.id }), { success: `${r.customerName}: заказ открыт` });
    if (res?.orderId) props.onArrived(res.orderId);
  };
  const cancel = async (r: Reservation) => {
    const ok = await confirm({ title: `Отменить бронь — ${r.customerName}?`, confirmText: 'Отменить бронь', danger: true, reason: { label: 'Причина', placeholder: 'Гость перенёс', required: true } });
    if (!ok.ok) return;
    if (await run(() => rpc.cafe.reservations.cancel({ id: r.id, reason: ok.reason ?? '' }), { success: 'Бронь отменена' })) void list.refresh();
  };
  const noShow = async (r: Reservation) => {
    if (await run(() => rpc.cafe.reservations.noShow({ id: r.id }), { success: 'Отмечено: не пришли' })) void list.refresh();
  };

  return (
    <>
      <Sheet title="Брони столов" onClose={props.onClose}>
        <div class="flex flex-wrap items-center gap-2">
          <div class="min-w-[180px] flex-1">
            <DatePicker value={date()} onChange={setDate} ariaLabel="День броней" />
          </div>
          <Show when={props.canWrite}>
            <Button tone="primary" icon="plus" onClick={() => setEdit('new')}>
              Бронь
            </Button>
          </Show>
        </div>
        <Busy on={list.changing()} class="flex flex-col gap-3.5">
          <Show when={list.data() && rows().length > 0}>
            <div class="text-[13px] text-muted-foreground">
              {rows().length} {plural(rows().length, 'бронь', 'брони', 'броней')}
              {waiting().length ? ` · ждём ${waiting().length}` : ''} · гостей {rows().filter((x) => x.status !== 'cancelled').reduce((s, x) => s + x.guests, 0)}
            </div>
          </Show>
          <Show when={!(list.loading() && !list.data())} fallback={<Skeleton lines={3} />}>
            <Show when={rows().length > 0} fallback={<EmptyState icon="calendar" title="Броней на этот день нет" text={props.canWrite ? 'Гость звонит — нажмите «Бронь»: имя, телефон, время и стол.' : undefined} />}>
              <div class={cardList}>
                <For each={rows()}>
                  {(r) => {
                    const late = () => r.status === 'booked' && new Date(r.startsAt).getTime() < now();
                    return (
                      <div {...cardItem()} style={{ opacity: r.status === 'cancelled' || r.status === 'no_show' ? 0.6 : 1 }}>
                        <div class={itemMain}>
                          <div class={itemTitle}>
                            {formatTime(r.startsAt)}–{formatTime(r.endsAt)} · {r.customerName}
                          </div>
                          <div class={itemSub}>
                            {r.guests} {plural(r.guests, 'гость', 'гостя', 'гостей')} · {r.tableName ?? 'стол не назначен'}
                            {r.customerPhone ? ` · ${r.customerPhone}` : ''}
                          </div>
                          <Show when={r.note}>
                            <div class={itemSub}>{r.note}</div>
                          </Show>
                          <Show when={r.status === 'cancelled' && r.cancelReason}>
                            <div class={itemSub}>Отмена: {r.cancelReason}</div>
                          </Show>
                        </div>
                        <div class={itemSide}>
                          <Show when={late()} fallback={<Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>}>
                            <Badge tone="warning">опаздывают</Badge>
                          </Show>
                          <Show when={props.canWrite && r.status === 'booked'}>
                            <Button tone="success" size="sm" onClick={() => arrive(r)} disabled={!r.tableId} title={r.tableId ? undefined : 'Сначала назначьте стол'}>
                              Пришли
                            </Button>
                          </Show>
                        </div>
                        <Show when={props.canWrite && r.status === 'booked'}>
                          <Menu
                            label={r.customerName}
                            items={[
                              { label: 'Изменить', icon: 'edit', onClick: () => setEdit(r) },
                              ...(late() ? [{ label: 'Не пришли', icon: 'alert' as const, onClick: () => void noShow(r) }] : []),
                              { label: 'Отменить бронь', icon: 'trash', danger: true, onClick: () => void cancel(r) },
                            ]}
                          />
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>
          </Show>
        </Busy>
      </Sheet>
      <Show when={edit()}>
        {(e) => (
          <ReservationForm
            r={e() === 'new' ? null : (e() as Reservation)}
            tables={props.tables}
            date={date()}
            onClose={() => setEdit(null)}
            onDone={() => {
              setEdit(null);
              void list.refresh();
            }}
          />
        )}
      </Show>
    </>
  );
}
