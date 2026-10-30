import { useState } from 'react';
import { api } from '../../shared/api';
import { useAuth } from '../../shared/auth';
import { formatDuration, formatUZS, todayISO } from '../../shared/format';
import { Field, Segmented, Sheet, SheetActions, useAction, useFormError } from '../../shared/ui';
import { time as timeRule } from '../../shared/validate';
import type { SalonMaster, SalonService, Visit } from '../../shared/types';
import CustomerPicker, { emptyCustomer, type CustomerValue } from '../CustomerPicker';
import DatePicker from '../DatePicker';
import TimePicker from '../TimePicker';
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
  // Мастер без права на всю запись записывает только к себе
  const onlySelf = !can('visits.manage');
  const [kind, setKind] = useState<'booking' | 'queue'>(defaultKind);
  const [masterId, setMasterId] = useState<string>(String(onlySelf ? user?.id ?? '' : defaultMasterId ?? (defaultKind === 'booking' ? masters[0]?.id ?? '' : '')));
  const [date, setDate] = useState(defaultDate ?? todayISO());
  const [time, setTime] = useState(nextSlot());
  const [serviceIds, setServiceIds] = useState<number[]>([]);
  const [customer, setCustomer] = useState<CustomerValue>({ ...emptyCustomer });
  const [note, setNote] = useState('');
  const chosen = services.filter((s) => serviceIds.includes(s.id));
  const total = chosen.reduce((s, x) => s + x.price, 0);
  const minutes = chosen.reduce((s, x) => s + x.durationMin, 0);

  const form = useFormError([
    ['masterId', kind === 'booking' && !masterId && 'Выберите мастера'],
    [
      'startsAt',
      kind === 'booking' && (timeRule(time, 'Укажите время') || (new Date(`${date}T${time}:00`).getTime() < Date.now() - 15 * 60_000 && 'Это время уже прошло')),
    ],
  ]);

  async function submit() {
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
    };
    const r = await run(() => api<Visit>('/api/salon/visits', { method: 'POST', body }), {
      success: kind === 'booking' ? 'Клиент записан' : 'Клиент в очереди',
      onError: form.handle,
    });
    if (r) onDone(r);
  }

  const primary = (kind === 'booking' ? 'Записать' : 'В очередь') + (total ? ` · ${formatUZS(total)}` : '');
  return (
    <Sheet title={kind === 'booking' ? 'Запись к мастеру' : 'Живая очередь'} onClose={onClose} locked={pending} wide footer={<SheetActions onCancel={onClose} primaryText={primary} tone="success" onPrimary={submit} loading={pending} />}>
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
