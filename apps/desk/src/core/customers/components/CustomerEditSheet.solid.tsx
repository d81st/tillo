/** @jsxImportSource solid-js */
import { createEffect, createSignal, on, Show } from 'solid-js';
import { formatUZS, maskPhone, TRUST_LABELS } from '../../../shared/format';
import type { TrustStatus } from '../../../shared/types';
import { intRange, phone as phoneRule, required } from '../../../shared/validate';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Input } from '../../../solid/components/ui/parts.solid';
import { Chips, Field, FormStep, MoneyInput, MoreFields, NumberStepper, Sheet, SheetActions, Switch, fieldMsg, useAction, useFormError } from '../../../solid/shared/ui';
import type { CreditHistory, Customer, CustomerRef } from '../customers.types';
import { createCustomerModules } from '../customers.modules.solid';
import { emptyCustomer, type CustomerValue } from '../customers.value';
import CustomerPicker from './CustomerPicker.solid';
import * as customersApi from '../customers.api';

interface Detail extends Customer {
  limit: number;
  credit: CreditHistory;
  guarantor: CustomerRef | null;
}

/**
 * Новый клиент или изменение данных (как CustomerEditSheet.tsx): имя, телефон, доверие и лимит, поручитель, скидка,
 * заметка. Поля заполняются один раз — живые перемены не стирают то, что сейчас вводят.
 */
export default function CustomerEditSheet(props: { customer: Customer | null; onClose: () => void; onDone: () => void }) {
  const customer = props.customer;
  const { can, user, hasModule } = useAuth();
  // Скидка по умолчанию — если её подставляет модуль (клуб: при оплате сессии)
  const modules = createCustomerModules();
  const discountMod = () => modules().find((m) => m.discount)?.discount ?? null;
  const withDiscount = () => !!discountMod();
  // Без модуля «Долги» — ни доверия с лимитом, ни поручителя: только данные клиента
  const withDebts = () => hasModule('debts');
  const { run, pending } = useAction();
  const manager = () => user()?.role === 'owner' || user()?.role === 'admin';
  const [name, setName] = createSignal(customer?.name ?? '');
  const [phone, setPhone] = createSignal(customer?.phone ? maskPhone(customer.phone) : '');
  const [note, setNote] = createSignal(customer?.note ?? '');
  const [discount, setDiscount] = createSignal(String(customer?.defaultDiscountPct ?? 0));
  const [active, setActive] = createSignal(customer?.isActive ?? true);
  const [status, setStatus] = createSignal<TrustStatus>(customer?.trustStatus ?? 'normal');
  const [statusReason, setStatusReason] = createSignal('');
  const [limit, setLimit] = createSignal<number | null>(customer?.personalLimit ?? null);
  const [consent, setConsent] = createSignal(!!customer?.consentAt);
  const [guarantor, setGuarantor] = createSignal<CustomerValue>({ ...emptyCustomer });
  const detail = createLiveQuery({ fetch: () => (customer ? customersApi.getCustomer<Detail>(customer.id) : Promise.resolve(null)) });
  // Поручитель — из первого ответа сервера; дальше его выбирает человек
  createEffect(
    on(
      () => detail.data()?.id,
      (id) => {
        const g = detail.data()?.guarantor;
        if (id && g) setGuarantor({ customerId: g.id, customerName: g.name, phone: g.phone, trustStatus: g.trustStatus });
      },
    ),
  );

  const statusChanged = () => !!customer && status() !== customer.trustStatus;
  const hasHistory = () => (detail.data()?.credit.debtsCount ?? 0) > 0;
  const form = useFormError(() => [
    ['name', required(name(), 'Укажите имя клиента')],
    ['phone', phoneRule(phone())],
    ['defaultDiscountPct', withDiscount() && intRange(discount(), 0, 100, 'Скидка — целое число от 0 до 100', { optional: true })],
    ['statusReason', statusChanged() && statusReason().trim().length < 3 && 'Укажите причину смены статуса — минимум 3 символа'],
    ['guarantorId', !!customer && guarantor().customerId === customer.id && 'Клиент не может быть поручителем сам себе'],
  ]);

  async function submit() {
    if (!form.valid()) return;
    const body = {
      name: name().trim(),
      phone: phone(),
      note: note().trim(),
      defaultDiscountPct: Number(discount()) || 0,
      isActive: active(),
      guarantorId: guarantor().customerId ?? null,
      consent: consent(),
      ...(customer && manager() && withDebts() ? { trustStatus: status(), personalLimit: limit(), statusReason: statusReason().trim() } : {}),
    };
    const r = await run(() => customersApi.saveCustomer(customer?.id, body), { success: customer ? 'Клиент сохранён' : 'Клиент добавлен', onError: form.handle });
    if (r) props.onDone();
  }
  return (
    <Sheet
      title={customer ? `Изменить · ${customer.name}` : 'Новый клиент'}
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onClose} primaryText={customer ? 'Сохранить' : 'Добавить'} onPrimary={() => void submit()} loading={pending()} />}
    >
      <FormStep n={1} title="Контакты">
        <Field label="Имя *" error={form.of('name')}>
          <Input type="text" value={name()} maxLength={100} onInput={(e) => setName(e.currentTarget.value)} />
        </Field>
        <Field label="Телефон" error={form.of('phone')}>
          <Input
            type="tel"
            inputMode="tel"
            placeholder="+998 XX XXX XX XX"
            value={phone()}
            onInput={(e) => {
              const v = maskPhone(e.currentTarget.value);
              if (e.currentTarget.value !== v) e.currentTarget.value = v;
              setPhone(v);
            }}
          />
        </Field>
      </FormStep>
      <Show when={withDebts()}>
        <FormStep n={2} title="Долги и доверие">
          <Show when={customer}>
            <Field label="Статус" hint={manager() ? undefined : 'Меняет администратор или владелец'} error={form.of('trustStatus')}>
              <Chips
                options={(['reliable', 'normal', 'watch', 'stop'] as TrustStatus[]).map((t) => ({ value: t, label: TRUST_LABELS[t], tone: t === 'stop' ? ('danger' as const) : t === 'watch' ? ('warning' as const) : undefined }))}
                value={status()}
                onChange={(v) => manager() && setStatus(v)}
              />
            </Field>
            <Show when={statusChanged()}>
              <Field label="Причина смены статуса *" error={form.of('statusReason')}>
                <Input type="text" value={statusReason()} maxLength={200} placeholder="Вернул всё вовремя / третий раз просрочил" onInput={(e) => setStatusReason(e.currentTarget.value)} />
              </Field>
            </Show>
            <Field label="Личный лимит долга" hint={`Пусто — лимит по статусу${detail.data() ? ` (сейчас ${formatUZS(detail.data()!.limit)})` : ''}`} error={form.of('personalLimit')}>
              <MoneyInput value={limit()} onChange={setLimit} disabled={!manager()} placeholder="по статусу" />
            </Field>
          </Show>
          <CustomerPicker
            value={guarantor()}
            onChange={(g) => setGuarantor(g.customerId === customer?.id ? { ...emptyCustomer } : g)}
            label="Поручитель"
            existingOnly
            showPhone={false}
            error={form.of('guarantorId')}
          />
          <Show when={detail.data()?.guarantor}>
            {(g) => (
              <div class="text-muted-foreground" style={{ 'font-size': '13px' }}>
                Поручитель — клиент клуба: его статус «{TRUST_LABELS[g().trustStatus]}».
              </div>
            )}
          </Show>
        </FormStep>
      </Show>
      <MoreFields label="Дополнительно" summary={withDiscount() ? 'скидка, заметка' : 'заметка'} defaultOpen={!!note() || Number(discount()) > 0 || (!!customer && !active())}>
        <Show when={withDiscount()}>
          <Field label="Скидка по умолчанию, %" hint={can('discount.apply') ? discountMod()?.hint : 'Назначает сотрудник с правом скидок'} error={form.of('defaultDiscountPct')}>
            <NumberStepper value={discount()} onChange={setDiscount} min={0} max={100} step={5} suffix="%" disabled={!can('discount.apply')} label="Скидка по умолчанию" />
          </Field>
        </Show>
        <Field label="Заметка">
          <Input type="text" value={note()} maxLength={300} onInput={(e) => setNote(e.currentTarget.value)} />
        </Field>
        <Show when={customer}>
          <Switch
            checked={active()}
            onChange={setActive}
            disabled={hasHistory()}
            label="Активен"
            description={hasHistory() ? 'Клиента с историей долгов нельзя скрыть из базы' : 'Отключённые клиенты не показываются в поиске'}
          />
        </Show>
        <Show when={form.of('isActive')}>
          <div class={fieldMsg}>{form.of('isActive')}</div>
        </Show>
      </MoreFields>
      <Switch checked={consent()} onChange={setConsent} label="Согласие на хранение данных" description={`Клиент согласен, что клуб хранит его имя, телефон и историю ${withDebts() ? 'долгов' : 'визитов'}`} />
    </Sheet>
  );
}
