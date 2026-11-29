import { useState } from 'react';
import { useAuth } from '../../../../shared/auth';
import { formatDate, formatUZS } from '../../../../shared/format';
import { usePolling } from '../../../../shared/hooks';
import { Badge, Button, Chips, EmptyState, Field, Menu, SearchBox, Sheet, SheetActions, Skeleton, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction, useConfirm, useFormError } from '../../../../shared/ui';
import { CustomerPicker, emptyCustomer, type CustomerValue } from '../../../../core/customers';
import { PaymentPicker, buildSettlement, choiceError, initialChoice, type PaymentChoice } from '../../../../core/payments';
import { hoursText } from '../memberships.model';
import type { Membership, MembershipPlan } from '../memberships.types';
import * as membershipsApi from '../memberships.api';

const STATE: Record<Membership['state'], { label: string; tone: 'success' | 'neutral' | 'warning' | 'danger' }> = {
  active: { label: 'действует', tone: 'success' },
  used: { label: 'часы кончились', tone: 'neutral' },
  expired: { label: 'срок вышел', tone: 'warning' },
  cancelled: { label: 'отменён', tone: 'danger' },
};

/** Продать абонемент: клиент, тариф, оплата сразу (без долга) */
function SellSheet({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const plans = usePolling(() => membershipsApi.listPlans<MembershipPlan[]>(), 0);
  const active = (plans.data ?? []).filter((p) => p.isActive);
  const [planId, setPlanId] = useState<number | null>(null);
  const [customer, setCustomer] = useState<CustomerValue>(emptyCustomer);
  const [choice, setChoice] = useState<PaymentChoice>(initialChoice());
  const plan = active.find((p) => p.id === planId) ?? null;
  const price = plan?.price ?? 0;
  const form = useFormError([
    ['planId', !plan && 'Выберите абонемент'],
    ['customerName', !customer.customerId && !customer.customerName.trim() && 'Укажите клиента — часы записываются на него'],
  ]);
  const payErr = price > 0 ? choiceError(choice, price, false) : null;
  async function submit() {
    if (!form.valid() || payErr || !plan) return;
    const { settlement, payRest } = price > 0 ? buildSettlement(choice, price) : { settlement: { payments: [] }, payRest: undefined };
    const r = await run(
      () => membershipsApi.sell({ planId: plan.id, customer: { customerId: customer.customerId, customerName: customer.customerName.trim(), phone: customer.phone }, settlement, payRest }),
      { success: `Абонемент «${plan.name}» продан`, onError: form.handle },
    );
    if (r) onDone();
  }
  return (
    <Sheet title="Продать абонемент" onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText={plan ? `Принять ${formatUZS(price)}` : 'Продать'} tone="success" onPrimary={submit} loading={pending} disabled={!!payErr} />}>
      {plans.loading && !plans.data ? (
        <Skeleton lines={2} />
      ) : active.length === 0 ? (
        <EmptyState icon="wallet" title="Абонементов в продаже нет" text="Добавьте их в Настройки → Тарифы → Абонементы." />
      ) : (
        <Field label="Абонемент *" error={form.of('planId')}>
          <Chips value={planId} onChange={setPlanId} options={active.map((p) => ({ value: p.id, label: `${p.name} · ${formatUZS(p.price)}` }))} />
        </Field>
      )}
      {plan && (
        <div className="text-[13px] text-muted-foreground">
          {hoursText(plan.minutes)} · {plan.validDays ? `действует ${plan.validDays} дн.` : 'бессрочно'} · {plan.zone ? `только «${plan.zone}»` : 'на любых точках'}
        </div>
      )}
      <CustomerPicker value={customer} onChange={setCustomer} required error={form.of('customerName', 'customerId')} />
      {plan && price > 0 && <PaymentPicker total={price} value={choice} onChange={setChoice} canDebt={false} />}
      {(payErr || form.of('payments', 'debt')) && <div className="text-[13px] text-destructive">{payErr ?? form.of('payments', 'debt')}</div>}
    </Sheet>
  );
}

/** Абонементы на кассе: кто сколько часов купил и сколько осталось, продажа и отмена с возвратом */
export default function MembershipsSheet({ onClose }: { onClose: () => void }) {
  const { can, user } = useAuth();
  const confirm = useConfirm();
  const { run } = useAction();
  const [q, setQ] = useState('');
  const data = usePolling(() => membershipsApi.listMemberships<Membership[]>(q), 0, [q]);
  const [selling, setSelling] = useState(false);
  const seller = can('session.close') && user?.role !== 'owner';
  const list = data.data ?? [];

  const cancel = async (m: Membership) => {
    const fair = Math.round((m.price * m.minutesLeft) / m.minutesTotal);
    const ok = await confirm({
      title: `Отменить абонемент «${m.name}» — ${m.customerName}?`,
      message: `Осталось ${hoursText(m.minutesLeft)} из ${hoursText(m.minutesTotal)}. Клиенту вернётся ${formatUZS(fair)} наличными из кассы.`,
      confirmText: 'Отменить и вернуть',
      danger: true,
      reason: { label: 'Причина', placeholder: 'Клиент переезжает', required: true },
    });
    if (!ok.ok) return;
    const r = await run(() => membershipsApi.cancel(m.id, { reason: ok.reason, refundMethod: 'cash' }), { success: `Возврат ${formatUZS(fair)}` });
    if (r) data.refresh();
  };

  return (
    <>
      <Sheet title="Абонементы" onClose={onClose}>
        <div className="flex flex-wrap items-center gap-2">
          <SearchBox className="min-w-[200px] flex-1" placeholder="Имя или телефон клиента" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Поиск абонемента" />
          {seller && (
            <Button tone="primary" icon="plus" onClick={() => setSelling(true)}>
              Продать
            </Button>
          )}
        </div>
        {data.loading && !data.data ? (
          <Skeleton lines={4} />
        ) : list.length === 0 ? (
          <EmptyState icon="wallet" title={q ? 'Ничего не нашлось' : 'Абонементов ещё не продавали'} text={q ? undefined : 'Клиент платит сразу за пакет часов и тратит их частями: при оплате сессии выберите «Оплатить абонементом».'} />
        ) : (
          <div className={cardList}>
            {list.map((m) => (
              <div {...cardItem()} key={m.id} style={{ opacity: m.state === 'active' ? 1 : 0.65 }}>
                <div className={itemMain}>
                  <div className={itemTitle}>{m.customerName}</div>
                  <div className={itemSub}>
                    {m.name}
                    {m.zone ? ` · «${m.zone}»` : ''} · куплен {formatDate(m.soldAt)}
                    {m.expiresAt ? ` · до ${formatDate(m.expiresAt)}` : ''}
                  </div>
                  {m.state === 'cancelled' && m.refundAmount > 0 && <div className={itemSub}>возвращено {formatUZS(m.refundAmount)}</div>}
                </div>
                <div className={itemSide}>
                  <b className="tabular-nums">{hoursText(m.minutesLeft)}</b>
                  <Badge tone={STATE[m.state].tone}>{STATE[m.state].label}</Badge>
                </div>
                {can('session.void') && m.state !== 'cancelled' && m.minutesLeft > 0 && (
                  <Menu label={`${m.name} — ${m.customerName}`} items={[{ label: 'Отменить с возвратом', icon: 'undo', danger: true, onClick: () => cancel(m) }]} />
                )}
              </div>
            ))}
          </div>
        )}
      </Sheet>
      {selling && (
        <SellSheet
          onClose={() => setSelling(false)}
          onDone={() => {
            setSelling(false);
            data.refresh();
          }}
        />
      )}
    </>
  );
}
