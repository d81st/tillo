/** @jsxImportSource solid-js */
import { createEffect, createMemo, createSignal, For, on, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { ApiError } from '../../../shared/api';
import { formatDuration, formatUZS, todayISO } from '../../../shared/format';
import { time as timeRule } from '../../../shared/validate';
import CustomerPicker from '../../../core/customers/components/CustomerPicker.solid';
import { emptyCustomer, type CustomerValue } from '../../../core/customers/customers.value';
import DatePicker from '../../../solid/shared/DatePicker.solid';
import TimePicker from '../../../solid/shared/TimePicker.solid';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Input, NativeSelect } from '../../../solid/components/ui/parts.solid';
import { Field, Segmented, Sheet, SheetActions, useAction, useConfirm, useFormError } from '../../../solid/shared/ui';
import type { FreeSlot, SalonMaster, SalonService, Visit } from '../salon.types';
import ServicePicker from './ServicePicker.solid';
import * as salonApi from '../salon.api';

function nextSlot(): string {
  const d = new Date(Date.now() + 15 * 60_000);
  d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Записать клиента к мастеру на время или поставить в живую очередь (как NewVisitSheet.tsx).
 * Обязательно только самое нужное: для записи — мастер и время; клиент и услуги — по желанию.
 * Свободное время — живое (тема salon): слот, который только что занял другой администратор или клиент в Telegram,
 * пропадает из выбора сразу, а не после ошибки «время занято».
 */
export default function NewVisitSheet(props: {
  masters: SalonMaster[];
  services: SalonService[];
  defaultKind?: 'booking' | 'queue';
  defaultMasterId?: number | null;
  defaultDate?: string;
  onClose: () => void;
  onDone: (v: Visit) => void;
}) {
  const { user, can } = useAuth();
  const { run, pending } = useAction();
  const confirm = useConfirm();
  // Мастер без права на всю запись записывает только к себе
  const onlySelf = !can('visits.manage');
  const defaultKind = props.defaultKind ?? 'booking';
  const [kind, setKind] = createSignal<'booking' | 'queue'>(defaultKind);
  const [masterId, setMasterId] = createSignal<string>(String(onlySelf ? user()?.id ?? '' : props.defaultMasterId ?? (defaultKind === 'booking' ? props.masters[0]?.id ?? '' : '')));
  const [date, setDate] = createSignal(props.defaultDate ?? todayISO());
  const [time, setTimeRaw] = createSignal(nextSlot());
  // Время выбрали сами — не подменяем его первым свободным
  let timeTouched = false;
  const setTime = (t: string) => {
    timeTouched = true;
    setTimeRaw(t);
  };
  const [serviceIds, setServiceIds] = createSignal<number[]>([]);
  const [customer, setCustomer] = createSignal<CustomerValue>({ ...emptyCustomer });
  const [note, setNote] = createSignal('');
  const chosen = () => props.services.filter((s) => serviceIds().includes(s.id));
  const total = () => chosen().reduce((s, x) => s + x.price, 0);
  const minutes = () => chosen().reduce((s, x) => s + x.durationMin, 0);
  // Свободное время мастера на дату — по его графику и записям
  const slotKey = createMemo(() => (kind() === 'booking' && masterId() ? `${date()}|${masterId()}|${serviceIds().join(',')}` : ''));
  const free = createLiveQuery({
    source: slotKey,
    fetch: (key) => {
      if (!key) return Promise.resolve(null);
      const [d, m, s] = key.split('|');
      return salonApi.freeSlots<{ slots: FreeSlot[]; durationMin: number }>(d, m, s);
    },
    topics: ['salon'],
    key: 'time',
  });
  const freeTimes = createMemo(() => free.data()?.slots.map((x) => x.time) ?? [], [], { equals: (a, b) => a.length === b.length && a.every((x, i) => x === b[i]) });
  // Шаг 15 минут даёт много кнопок — показываем через полчаса, если вариантов много
  const shownTimes = () => (freeTimes().length > 24 ? freeTimes().filter((t) => t.endsWith(':00') || t.endsWith(':30')) : freeTimes());
  // Подставляем ближайшее свободное время, пока кассир не выбрал своё
  createEffect(
    on(freeTimes, (list) => {
      if (!timeTouched && list.length && !list.includes(time())) setTimeRaw(list[0]);
    }),
  );

  const form = useFormError(() => [
    ['masterId', kind() === 'booking' && !masterId() && 'Выберите мастера'],
    ['startsAt', kind() === 'booking' && (timeRule(time(), 'Укажите время') || (new Date(`${date()}T${time()}:00`).getTime() < Date.now() - 15 * 60_000 && 'Это время уже прошло'))],
  ]);

  async function submit(force = false) {
    if (!form.valid()) return;
    const c = customer();
    const hasCustomer = c.customerId || c.customerName.trim() || c.phone.trim();
    const body = {
      kind: kind(),
      masterId: masterId() ? Number(masterId()) : undefined,
      startsAt: kind() === 'booking' ? new Date(`${date()}T${time()}:00`).toISOString() : undefined,
      serviceIds: serviceIds(),
      customer: hasCustomer ? (c.customerId ? { customerId: c.customerId } : { customerName: c.customerName.trim() || undefined, phone: c.phone || undefined }) : undefined,
      note: note().trim(),
      force: force || undefined,
    };
    let outside = '';
    const r = await run(() => salonApi.createVisit<Visit>(body), {
      success: kind() === 'booking' ? 'Клиент записан' : 'Клиент в очереди',
      onError: (e) => {
        // Мастер в это время не работает по графику — переспрашиваем
        if (e instanceof ApiError && e.code === 'OUTSIDE_SCHEDULE') {
          outside = e.message;
          return true;
        }
        return form.handle(e);
      },
    });
    if (r) return props.onDone(r);
    if (outside) {
      const ok = await confirm({ title: 'Вне графика мастера', message: outside, confirmText: 'Записать' });
      if (ok.ok) await submit(true);
    }
  }

  const primary = () => (kind() === 'booking' ? 'Записать' : 'В очередь') + (total() ? ` · ${formatUZS(total())}` : '');
  return (
    <Sheet
      title={kind() === 'booking' ? 'Запись к мастеру' : 'Живая очередь'}
      onClose={props.onClose}
      locked={pending()}
      wide
      footer={<SheetActions onCancel={props.onClose} primaryText={primary()} tone="success" onPrimary={() => void submit()} loading={pending()} />}
    >
      <Segmented
        block
        value={kind()}
        onChange={(k) => {
          setKind(k);
          if (k === 'booking' && !masterId() && props.masters[0]) setMasterId(String(props.masters[0].id));
        }}
        options={[
          { value: 'booking', label: 'На время' },
          { value: 'queue', label: 'В очередь (сейчас)' },
        ]}
      />
      <Show when={!onlySelf}>
        <Field label={kind() === 'booking' ? 'Мастер *' : 'Мастер'} error={form.of('masterId')}>
          <NativeSelect value={masterId()} onChange={(e) => setMasterId(e.currentTarget.value)}>
            <Show when={kind() === 'queue'}>
              <option value="">Любой свободный</option>
            </Show>
            <Show when={kind() === 'booking' && !masterId()}>
              <option value="">Выберите мастера</option>
            </Show>
            <For each={props.masters}>
              {(m) => (
                <option value={m.id}>
                  {m.name}
                  {m.busyVisitId ? ' — сейчас с клиентом' : ''}
                </option>
              )}
            </For>
          </NativeSelect>
        </Field>
      </Show>
      <Show when={kind() === 'booking'}>
        <div class="grid grid-cols-2 gap-2.5">
          <Field label="Дата *">
            <DatePicker value={date()} onChange={setDate} min={todayISO()} ariaLabel="Дата записи" />
          </Field>
          <Field label="Время *" error={form.of('startsAt')}>
            <TimePicker value={time()} onChange={setTime} ariaLabel="Время записи" />
          </Field>
        </div>
      </Show>
      <Show when={kind() === 'booking' && masterId() && free.data()}>
        <Field label="Свободно" hint={freeTimes().length ? 'По графику мастера и его записям' : undefined}>
          <Show
            when={freeTimes().length > 0}
            fallback={<div class="text-[14px] text-muted-foreground">{props.masters.find((m) => String(m.id) === masterId())?.name ?? 'У мастера'} в этот день свободного времени нет — выходной или всё занято.</div>}
          >
            <div class="grid grid-cols-[repeat(auto-fill,minmax(64px,1fr))] gap-1.5" role="group" aria-label="Свободное время">
              <For each={shownTimes()}>
                {(t) => (
                  <button
                    type="button"
                    onClick={() => setTime(t)}
                    aria-pressed={time() === t}
                    class={cn('min-h-10 rounded-md border px-1 font-mono text-[14px] tabular-nums', time() === t ? 'border-primary bg-primary text-white' : 'border-border bg-surface-2 hover:border-border-strong')}
                  >
                    {t}
                  </button>
                )}
              </For>
            </div>
          </Show>
        </Field>
      </Show>
      <Field label="Услуги" hint={kind() === 'booking' && minutes() ? `Запись займёт ${formatDuration(minutes())}` : 'Можно выбрать позже — у мастера'}>
        <ServicePicker services={props.services} value={serviceIds()} onChange={setServiceIds} />
      </Field>
      <CustomerPicker value={customer()} onChange={setCustomer} label="Клиент" />
      <Field label="Комментарий">
        <Input type="text" value={note()} maxLength={500} placeholder="Необязательно" onInput={(e) => setNote(e.currentTarget.value)} />
      </Field>
    </Sheet>
  );
}
