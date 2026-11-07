import { useEffect, useState } from 'react';
import { ApiError, api } from '../../../shared/api';
import { useAuth } from '../../../shared/auth';
import { usePolling } from '../../../shared/hooks';
import { formatDuration, formatUZS, todayISO } from '../../../shared/format';
import { Field, Segmented, Sheet, SheetActions, useAction, useConfirm, useFormError } from '../../../shared/ui/index';
import { time as timeRule } from '../../../shared/validate';
import type { FreeSlot, SalonMaster, SalonService, Visit } from '../../../shared/types';
import { cn } from '@/lib/utils';
import CustomerPicker, { emptyCustomer, type CustomerValue } from '../../customers/ui/CustomerPicker';
import DatePicker from '../../../shared/DatePicker';
import TimePicker from '../../../shared/TimePicker';
import ServicePicker from './ServicePicker';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';

function nextSlot(): string {
  const d = new Date(Date.now() + 15 * 60_000);
  d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Записать клиента к мастеру на время или поставить в живую очередь.
 * Обязательно только самое нужное: для записи — мастер и время; клиент и услуги — по желанию.
 */
export default function NewVisitSheet({
  masters,
  services,
  defaultKind = 'booking',
  defaultMasterId,
  defaultDate,
  onClose,
  onDone,
}: {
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
  const [kind, setKind] = useState<'booking' | 'queue'>(defaultKind);
  const [masterId, setMasterId] = useState<string>(String(onlySelf ? user?.id ?? '' : defaultMasterId ?? (defaultKind === 'booking' ? masters[0]?.id ?? '' : '')));
  const [date, setDate] = useState(defaultDate ?? todayISO());
  const [time, setTimeRaw] = useState(nextSlot());
  // Время выбрали сами — не подменяем его первым свободным
  const [timeTouched, setTimeTouched] = useState(false);
  const setTime = (t: string) => {
    setTimeTouched(true);
    setTimeRaw(t);
  };
  const [serviceIds, setServiceIds] = useState<number[]>([]);
  const [customer, setCustomer] = useState<CustomerValue>({ ...emptyCustomer });
  const [note, setNote] = useState('');
  const chosen = services.filter((s) => serviceIds.includes(s.id));
  const total = chosen.reduce((s, x) => s + x.price, 0);
  const minutes = chosen.reduce((s, x) => s + x.durationMin, 0);
  // Свободное время мастера на дату — по его графику и записям
  const free = usePolling(
    () =>
      kind === 'booking' && masterId
        ? api<{ slots: FreeSlot[]; durationMin: number }>(`/api/salon/slots?date=${date}&masterId=${masterId}&serviceIds=${serviceIds.join(',')}`)
        : Promise.resolve(null),
    0,
    [kind, masterId, date, serviceIds.join(',')],
  );
  const freeTimes = free.data?.slots.map((x) => x.time) ?? [];
  // Шаг 15 минут даёт много кнопок — показываем через полчаса, если вариантов много
  const shownTimes = freeTimes.length > 24 ? freeTimes.filter((t) => t.endsWith(':00') || t.endsWith(':30')) : freeTimes;
  // Подставляем ближайшее свободное время, пока кассир не выбрал своё
  useEffect(() => {
    if (!timeTouched && freeTimes.length && !freeTimes.includes(time)) setTimeRaw(freeTimes[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [free.data]);

  const form = useFormError([
    ['masterId', kind === 'booking' && !masterId && 'Выберите мастера'],
    [
      'startsAt',
      kind === 'booking' && (timeRule(time, 'Укажите время') || (new Date(`${date}T${time}:00`).getTime() < Date.now() - 15 * 60_000 && 'Это время уже прошло')),
    ],
  ]);

  async function submit(force = false) {
    if (!form.valid()) return;
    const hasCustomer = customer.customerId || customer.customerName.trim() || customer.phone.trim();
    const body = {
      kind,
      masterId: masterId ? Number(masterId) : undefined,
      startsAt: kind === 'booking' ? new Date(`${date}T${time}:00`).toISOString() : undefined,
      serviceIds,
      customer: hasCustomer
        ? customer.customerId
          ? { customerId: customer.customerId }
          : { customerName: customer.customerName.trim() || undefined, phone: customer.phone || undefined }
        : undefined,
      note: note.trim(),
      force: force || undefined,
    };
    let outside = '';
    const r = await run(() => api<Visit>('/api/salon/visits', { method: 'POST', body }), {
      success: kind === 'booking' ? 'Клиент записан' : 'Клиент в очереди',
      onError: (e) => {
        // Мастер в это время не работает по графику — переспрашиваем
        if (e instanceof ApiError && e.code === 'OUTSIDE_SCHEDULE') {
          outside = e.message;
          return true;
        }
        return form.handle(e);
      },
    });
    if (r) return onDone(r);
    if (outside) {
      const c = await confirm({ title: 'Вне графика мастера', message: outside, confirmText: 'Записать' });
      if (c.ok) await submit(true);
    }
  }

  const primary = (kind === 'booking' ? 'Записать' : 'В очередь') + (total ? ` · ${formatUZS(total)}` : '');
  return (
    <Sheet title={kind === 'booking' ? 'Запись к мастеру' : 'Живая очередь'} onClose={onClose} locked={pending} wide footer={<SheetActions onCancel={onClose} primaryText={primary} tone="success" onPrimary={() => submit()} loading={pending} />}>
      <Segmented
        block
        value={kind}
        onChange={(k) => {
          setKind(k);
          if (k === 'booking' && !masterId && masters[0]) setMasterId(String(masters[0].id));
        }}
        options={[
          { value: 'booking', label: 'На время' },
          { value: 'queue', label: 'В очередь (сейчас)' },
        ]}
      />
      {!onlySelf && (
        <Field label={kind === 'booking' ? 'Мастер *' : 'Мастер'} error={form.of('masterId')}>
          <NativeSelect value={masterId} onChange={(e) => setMasterId(e.target.value)}>
            {kind === 'queue' && <option value="">Любой свободный</option>}
            {kind === 'booking' && !masterId && <option value="">Выберите мастера</option>}
            {masters.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {m.busyVisitId ? ' — сейчас с клиентом' : ''}
              </option>
            ))}
          </NativeSelect>
        </Field>
      )}
      {kind === 'booking' && (
        <div className="grid grid-cols-2 gap-2.5">
          <Field label="Дата *">
            <DatePicker value={date} onChange={setDate} min={todayISO()} ariaLabel="Дата записи" />
          </Field>
          <Field label="Время *" error={form.of('startsAt')}>
            <TimePicker value={time} onChange={setTime} ariaLabel="Время записи" />
          </Field>
        </div>
      )}
      {kind === 'booking' && masterId && free.data && (
        <Field label="Свободно" hint={freeTimes.length ? 'По графику мастера и его записям' : undefined}>
          {freeTimes.length === 0 ? (
            <div className="text-[14px] text-muted-foreground">
              {masters.find((m) => String(m.id) === masterId)?.name ?? 'У мастера'} в этот день свободного времени нет — выходной или всё занято.
            </div>
          ) : (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Свободное время">
              {shownTimes.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTime(t)}
                  aria-pressed={time === t}
                  className={cn(
                    'min-h-[38px] min-w-[64px] rounded-md border px-2.5 font-mono text-[14px] tabular-nums',
                    time === t ? 'border-primary bg-primary text-white' : 'border-border bg-surface-2 hover:border-border-strong',
                  )}
                >
                  {t}
                </button>
              ))}
            </div>
          )}
        </Field>
      )}
      <Field label="Услуги" hint={kind === 'booking' && minutes ? `Запись займёт ${formatDuration(minutes)}` : 'Можно выбрать позже — у мастера'}>
        <ServicePicker services={services} value={serviceIds} onChange={setServiceIds} />
      </Field>
      <CustomerPicker value={customer} onChange={setCustomer} label="Клиент" />
      <Field label="Комментарий">
        <Input type="text" value={note} maxLength={500} placeholder="Необязательно" onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Sheet>
  );
}
