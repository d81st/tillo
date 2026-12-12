/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { formatUZS } from '../../../shared/format';
import CustomerPicker from '../../../core/customers/components/CustomerPicker.solid';
import { emptyCustomer, type CustomerValue } from '../../../core/customers/customers.value';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Input } from '../../../solid/components/ui/parts.solid';
import { Button, Field, Sheet, formRow, useAction } from '../../../solid/shared/ui';
import type { SalonService } from '../salon.types';
import * as salonApi from '../salon.api';

interface Plan {
  id: number;
  name: string;
  visits: number;
  price: number;
  serviceId: number | null;
  serviceName: string;
  isActive: boolean;
}

const digits = (set: (v: string) => void) => (e: InputEvent & { currentTarget: HTMLInputElement }) => {
  const v = e.currentTarget.value.replace(/\D/g, '');
  if (e.currentTarget.value !== v) e.currentTarget.value = v;
  set(v);
};

/**
 * Тарифы абонемента и продажа клиенту (как PassesSheet.tsx). Деньги сразу в кассу, визит списывается при оплате стрижки.
 * Тарифы живые (тема salon): добавленный на другом устройстве сразу можно продать.
 */
export default function PassesSheet(props: { services: SalonService[]; onClose: () => void }) {
  const { can } = useAuth();
  const { run, pending } = useAction();
  const plans = createLiveQuery({ fetch: () => salonApi.listPassPlans<Plan[]>(), topics: ['salon'] });
  const [name, setName] = createSignal('');
  const [visits, setVisits] = createSignal('5');
  const [price, setPrice] = createSignal('');
  const [serviceId, setServiceId] = createSignal<number | ''>('');
  const [customer, setCustomer] = createSignal<CustomerValue>({ ...emptyCustomer });
  const [planId, setPlanId] = createSignal<number | null>(null);
  const manage = () => can('services.manage');
  const sell = () => can('visits.pay');

  async function addPlan() {
    const r = await run(() => salonApi.savePassPlan(null, { name: name().trim(), visits: Number(visits()) || 1, price: Number(price()) || 0, serviceId: serviceId() || null }), { success: 'Абонемент добавлен' });
    if (r) {
      setName('');
      setPrice('');
      void plans.refresh();
    }
  }
  async function sellTo(method: 'cash' | 'card') {
    if (!planId()) return;
    const c = customer();
    const r = await run(() => salonApi.sellPass({ planId: planId(), customer: { customerId: c.customerId, customerName: c.customerName, phone: c.phone }, payRest: method }), { success: 'Абонемент продан' });
    if (r) props.onClose();
  }

  return (
    <Sheet title="Абонементы салона" onClose={props.onClose}>
      <div class="flex flex-col gap-3">
        <For each={(plans.data() ?? []).filter((p) => p.isActive)}>
          {(p) => (
            <button type="button" onClick={() => sell() && setPlanId(p.id)} class={planId() === p.id ? 'rounded-md border border-primary px-3 py-2 text-left' : 'rounded-md border border-border px-3 py-2 text-left'}>
              <b>{p.name}</b>
              <div class="text-[13px] text-muted-foreground">
                {p.visits} визитов · {formatUZS(p.price)}
                {p.serviceName ? ` · ${p.serviceName}` : ' · любые услуги'}
              </div>
            </button>
          )}
        </For>
        <Show when={sell()}>
          <CustomerPicker value={customer()} onChange={setCustomer} label="Кому продать" />
          <div class="flex gap-2">
            <Button tone="primary" disabled={pending() || !planId()} onClick={() => void sellTo('cash')}>
              Наличные
            </Button>
            <Button disabled={pending() || !planId()} onClick={() => void sellTo('card')}>
              Карта
            </Button>
          </div>
        </Show>
        <Show when={manage()}>
          <div class="flex flex-col gap-2 border-t border-border pt-3">
            <b>Новый тариф</b>
            <Field label="Название">
              <Input value={name()} onInput={(e) => setName(e.currentTarget.value)} placeholder="5 стрижек" />
            </Field>
            <div class={formRow}>
              <Field label="Визитов">
                <Input value={visits()} inputMode="numeric" onInput={digits(setVisits)} />
              </Field>
              <Field label="Цена, сум">
                <Input value={price()} inputMode="numeric" onInput={digits(setPrice)} />
              </Field>
            </div>
            <Field label="Только услуга" hint="Пусто — любые услуги салона">
              <select class="h-11 w-full rounded-md border border-border bg-background px-3" value={serviceId()} onChange={(e) => setServiceId(e.currentTarget.value ? Number(e.currentTarget.value) : '')}>
                <option value="">Любые</option>
                <For each={props.services.filter((s) => s.isActive)}>{(s) => <option value={s.id}>{s.name}</option>}</For>
              </select>
            </Field>
            <Button tone="secondary" disabled={pending() || !name().trim()} onClick={() => void addPlan()}>
              Добавить тариф
            </Button>
          </div>
        </Show>
      </div>
    </Sheet>
  );
}
