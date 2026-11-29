import { useState } from 'react';
import { useAuth } from '../../../shared/auth';
import { formatUZS } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import { Button, Field, Sheet, formRow, useAction } from '../../../shared/ui';
import { CustomerPicker, emptyCustomer, type CustomerValue } from '../../../core/customers';
import type { SalonService } from '../salon.types';
import { Input } from '@/components/ui/input';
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

/** Тарифы абонемента и продажа клиенту. Деньги сразу в кассу, визит списывается при оплате стрижки. */
export default function PassesSheet({ services, onClose }: { services: SalonService[]; onClose: () => void }) {
  const { can } = useAuth();
  const { run, pending } = useAction();
  const plans = usePolling(() => salonApi.listPassPlans<Plan[]>(), 0);
  const [name, setName] = useState('');
  const [visits, setVisits] = useState('5');
  const [price, setPrice] = useState('');
  const [serviceId, setServiceId] = useState<number | ''>('');
  const [customer, setCustomer] = useState<CustomerValue>({ ...emptyCustomer });
  const [planId, setPlanId] = useState<number | null>(null);
  const manage = can('services.manage');
  const sell = can('visits.pay');

  async function addPlan() {
    const r = await run(
      () => salonApi.savePassPlan(null, { name: name.trim(), visits: Number(visits) || 1, price: Number(price) || 0, serviceId: serviceId || null }),
      { success: 'Абонемент добавлен' },
    );
    if (r) {
      setName('');
      setPrice('');
      plans.refresh();
    }
  }
  async function sellTo(method: 'cash' | 'card') {
    if (!planId) return;
    const r = await run(
      () => salonApi.sellPass({ planId, customer: { customerId: customer.customerId, customerName: customer.customerName, phone: customer.phone }, payRest: method }),
      { success: 'Абонемент продан' },
    );
    if (r) onClose();
  }

  return (
    <Sheet title="Абонементы салона" onClose={onClose}>
      <div className="flex flex-col gap-3">
        {(plans.data ?? []).filter((p) => p.isActive).map((p) => (
          <button key={p.id} type="button" onClick={() => sell && setPlanId(p.id)} className={planId === p.id ? 'rounded-md border border-primary px-3 py-2 text-left' : 'rounded-md border border-border px-3 py-2 text-left'}>
            <b>{p.name}</b>
            <div className="text-[13px] text-muted-foreground">{p.visits} визитов · {formatUZS(p.price)}{p.serviceName ? ` · ${p.serviceName}` : ' · любые услуги'}</div>
          </button>
        ))}
        {sell && (
          <>
            <CustomerPicker value={customer} onChange={setCustomer} label="Кому продать" />
            <div className="flex gap-2">
              <Button tone="primary" disabled={pending || !planId} onClick={() => sellTo('cash')}>Наличные</Button>
              <Button disabled={pending || !planId} onClick={() => sellTo('card')}>Карта</Button>
            </div>
          </>
        )}
        {manage && (
          <div className="flex flex-col gap-2 border-t border-border pt-3">
            <b>Новый тариф</b>
            <Field label="Название"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="5 стрижек" /></Field>
            <div className={formRow}>
              <Field label="Визитов"><Input value={visits} inputMode="numeric" onChange={(e) => setVisits(e.target.value.replace(/\D/g, ''))} /></Field>
              <Field label="Цена, сум"><Input value={price} inputMode="numeric" onChange={(e) => setPrice(e.target.value.replace(/\D/g, ''))} /></Field>
            </div>
            <Field label="Только услуга" hint="Пусто — любые услуги салона">
              <select className="h-11 w-full rounded-md border border-border bg-background px-3" value={serviceId} onChange={(e) => setServiceId(e.target.value ? Number(e.target.value) : '')}>
                <option value="">Любые</option>
                {services.filter((s) => s.isActive).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
            <Button tone="secondary" disabled={pending || !name.trim()} onClick={addPlan}>Добавить тариф</Button>
          </div>
        )}
      </div>
    </Sheet>
  );
}
