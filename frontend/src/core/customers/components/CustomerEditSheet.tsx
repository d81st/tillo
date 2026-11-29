import { useState } from 'react';
import { useAuth } from '../../../shared/auth';
import { usePolling } from '../../../shared/hooks';
import { formatUZS, maskPhone, TRUST_LABELS } from '../../../shared/format';
import { Chips, Field, FormStep, MoneyInput, MoreFields, NumberStepper, Sheet, SheetActions, Switch, fieldMsg, useAction, useFormError } from '../../../shared/ui';
import type { CreditHistory, Customer, CustomerRef } from '../customers.types';
import type { TrustStatus } from '../../../shared/types';
import CustomerPicker, { emptyCustomer, type CustomerValue } from './CustomerPicker';
import { intRange, phone as phoneRule, required } from '../../../shared/validate';
import { Input } from '@/components/ui/input';
import * as customersApi from '../customers.api';
import { useCustomerModules } from '../customers.modules';

interface Detail extends Customer {
  limit: number;
  credit: CreditHistory;
  guarantor: CustomerRef | null;
}

/** Новый клиент или изменение данных: имя, телефон, доверие и лимит, поручитель, скидка, заметка */
export default function CustomerEditSheet({ customer, onClose, onDone }: { customer: Customer | null; onClose: () => void; onDone: () => void }) {
  const { can, user, hasModule } = useAuth();
  // Скидка по умолчанию — если её подставляет модуль (клуб: при оплате сессии)
  const discountMod = useCustomerModules().find((m) => m.discount)?.discount ?? null;
  const withDiscount = !!discountMod;
  // Без модуля «Долги» — ни доверия с лимитом, ни поручителя: только данные клиента
  const withDebts = hasModule('debts');
  const { run, pending } = useAction();
  const manager = user?.role === 'owner' || user?.role === 'admin';
  const [name, setName] = useState(customer?.name ?? '');
  const [phone, setPhone] = useState(customer?.phone ? maskPhone(customer.phone) : '');
  const [note, setNote] = useState(customer?.note ?? '');
  const [discount, setDiscount] = useState(String(customer?.defaultDiscountPct ?? 0));
  const [active, setActive] = useState(customer?.isActive ?? true);
  const [status, setStatus] = useState<TrustStatus>(customer?.trustStatus ?? 'normal');
  const [statusReason, setStatusReason] = useState('');
  const [limit, setLimit] = useState<number | null>(customer?.personalLimit ?? null);
  const [consent, setConsent] = useState(!!customer?.consentAt);
  const [guarantor, setGuarantor] = useState<CustomerValue>({ ...emptyCustomer });
  const [detail, setDetail] = useState<Detail | null>(null);

  usePolling(async () => {
    if (!customer) return null;
    const d = await customersApi.getCustomer<Detail>(customer.id);
    setDetail(d);
    if (d.guarantor) setGuarantor({ customerId: d.guarantor.id, customerName: d.guarantor.name, phone: d.guarantor.phone, trustStatus: d.guarantor.trustStatus });
    return d;
  }, 0, [customer?.id]);

  const statusChanged = !!customer && status !== customer.trustStatus;
  const hasHistory = (detail?.credit.debtsCount ?? 0) > 0;
  const form = useFormError([
    ['name', required(name, 'Укажите имя клиента')],
    ['phone', phoneRule(phone)],
    ['defaultDiscountPct', withDiscount && intRange(discount, 0, 100, 'Скидка — целое число от 0 до 100', { optional: true })],
    ['statusReason', statusChanged && statusReason.trim().length < 3 && 'Укажите причину смены статуса — минимум 3 символа'],
    ['guarantorId', !!customer && guarantor.customerId === customer.id && 'Клиент не может быть поручителем сам себе'],
  ]);

  async function submit() {
    if (!form.valid()) return;
    const body = {
      name: name.trim(),
      phone,
      note: note.trim(),
      defaultDiscountPct: Number(discount) || 0,
      isActive: active,
      guarantorId: guarantor.customerId ?? null,
      consent,
      ...(customer && manager && withDebts ? { trustStatus: status, personalLimit: limit, statusReason: statusReason.trim() } : {}),
    };
    const r = await run(() => customersApi.saveCustomer(customer?.id, body), {
      success: customer ? 'Клиент сохранён' : 'Клиент добавлен',
      onError: form.handle,
    });
    if (r) onDone();
  }
  return (
    <Sheet
      title={customer ? `Изменить · ${customer.name}` : 'Новый клиент'}
      onClose={onClose}
      locked={pending}
      footer={<SheetActions onCancel={onClose} primaryText={customer ? 'Сохранить' : 'Добавить'} onPrimary={submit} loading={pending} />}
    >
      <FormStep n={1} title="Контакты">
      <Field label="Имя *" error={form.of('name')}>
        <Input type="text" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Телефон" error={form.of('phone')}>
        <Input type="tel" inputMode="tel" placeholder="+998 XX XXX XX XX" value={phone} onChange={(e) => setPhone(maskPhone(e.target.value))} />
      </Field>
      </FormStep>
      {withDebts && (
      <FormStep n={2} title="Долги и доверие">
      {customer && (
        <>
          <Field label="Статус" hint={manager ? undefined : 'Меняет администратор или владелец'} error={form.of('trustStatus')}>
            <Chips
              options={(['reliable', 'normal', 'watch', 'stop'] as TrustStatus[]).map((t) => ({ value: t, label: TRUST_LABELS[t], tone: t === 'stop' ? 'danger' : t === 'watch' ? 'warning' : undefined }))}
              value={status}
              onChange={(v) => manager && setStatus(v)}
            />
          </Field>
          {statusChanged && (
            <Field label="Причина смены статуса *" error={form.of('statusReason')}>
              <Input type="text" value={statusReason} maxLength={200} placeholder="Вернул всё вовремя / третий раз просрочил" onChange={(e) => setStatusReason(e.target.value)} />
            </Field>
          )}
          <Field label="Личный лимит долга" hint={`Пусто — лимит по статусу${detail ? ` (сейчас ${formatUZS(detail.limit)})` : ''}`} error={form.of('personalLimit')}>
            <MoneyInput value={limit} onChange={setLimit} disabled={!manager} placeholder="по статусу" />
          </Field>
        </>
      )}
      <CustomerPicker
        value={guarantor}
        onChange={(g) => setGuarantor(g.customerId === customer?.id ? { ...emptyCustomer } : g)}
        label="Поручитель"
        existingOnly
        showPhone={false}
        error={form.of('guarantorId')}
      />
      {detail?.guarantor && (
        <div className="text-muted-foreground" style={{ fontSize: 13 }}>
          Поручитель — клиент клуба: его статус «{TRUST_LABELS[detail.guarantor.trustStatus]}».
        </div>
      )}
      </FormStep>
      )}
      <MoreFields label="Дополнительно" summary={withDiscount ? 'скидка, заметка' : 'заметка'} defaultOpen={!!note || Number(discount) > 0 || (!!customer && !active)}>
      {withDiscount && <Field label="Скидка по умолчанию, %" hint={can('discount.apply') ? discountMod?.hint : 'Назначает сотрудник с правом скидок'} error={form.of('defaultDiscountPct')}>
        <NumberStepper value={discount} onChange={setDiscount} min={0} max={100} step={5} suffix="%" disabled={!can('discount.apply')} label="Скидка по умолчанию" />
      </Field>}
      <Field label="Заметка">
        <Input type="text" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {customer && (
        <Switch
          checked={active}
          onChange={setActive}
          disabled={hasHistory}
          label="Активен"
          description={hasHistory ? 'Клиента с историей долгов нельзя скрыть из базы' : 'Отключённые клиенты не показываются в поиске'}
        />
      )}
      {form.of('isActive') && <div className={fieldMsg}>{form.of('isActive')}</div>}
      </MoreFields>
      <Switch checked={consent} onChange={setConsent} label="Согласие на хранение данных" description={`Клиент согласен, что клуб хранит его имя, телефон и историю ${withDebts ? 'долгов' : 'визитов'}`} />
    </Sheet>
  );
}
