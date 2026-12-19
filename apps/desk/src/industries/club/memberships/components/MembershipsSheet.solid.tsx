/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { formatDate, formatUZS } from '../../../../shared/format';
import { emptyCustomer, type CustomerValue } from '../../../../core/customers/customers.value';
import CustomerPicker from '../../../../core/customers/components/CustomerPicker.solid';
import PaymentPicker from '../../../../core/payments/components/PaymentPicker.solid';
import { buildSettlement, choiceError, initialChoice, type PaymentChoice } from '../../../../core/payments/payments.choice';
import { useAuth } from '../../../../solid/shared/auth';
import { createLiveQuery } from '../../../../solid/shared/hooks';
import { Badge, Button, Chips, EmptyState, Field, Menu, SearchBox, Sheet, SheetActions, Skeleton, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction, useConfirm, useFormError } from '../../../../solid/shared/ui';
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
function SellSheet(props: { onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const plans = createLiveQuery({ fetch: () => membershipsApi.listPlans<MembershipPlan[]>(), topics: ['memberships'] });
  const active = () => (plans.data() ?? []).filter((p) => p.isActive);
  const [planId, setPlanId] = createSignal<number | null>(null);
  const [customer, setCustomer] = createSignal<CustomerValue>(emptyCustomer);
  const [choice, setChoice] = createSignal<PaymentChoice>(initialChoice());
  const plan = () => active().find((p) => p.id === planId()) ?? null;
  const price = () => plan()?.price ?? 0;
  const form = useFormError(() => [
    ['planId', !plan() && 'Выберите абонемент'],
    ['customerName', !customer().customerId && !customer().customerName.trim() && 'Укажите клиента — часы записываются на него'],
  ]);
  const payErr = () => (price() > 0 ? choiceError(choice(), price(), false) : null);
  async function submit() {
    const p = plan();
    if (!form.valid() || payErr() || !p) return;
    const { settlement, payRest } = price() > 0 ? buildSettlement(choice(), price()) : { settlement: { payments: [] }, payRest: undefined };
    const c = customer();
    const r = await run(() => membershipsApi.sell({ planId: p.id, customer: { customerId: c.customerId, customerName: c.customerName.trim(), phone: c.phone }, settlement, payRest }), {
      success: `Абонемент «${p.name}» продан`,
      onError: form.handle,
    });
    if (r) props.onDone();
  }
  return (
    <Sheet
      title="Продать абонемент"
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onClose} primaryText={plan() ? `Принять ${formatUZS(price())}` : 'Продать'} tone="success" onPrimary={submit} loading={pending()} disabled={!!payErr()} />}
    >
      <Show when={!(plans.loading() && !plans.data())} fallback={<Skeleton lines={2} />}>
        <Show when={active().length > 0} fallback={<EmptyState icon="wallet" title="Абонементов в продаже нет" text="Добавьте их в Настройки → Тарифы → Абонементы." />}>
          <Field label="Абонемент *" error={form.of('planId')}>
            <Chips value={planId()} onChange={setPlanId} options={active().map((p) => ({ value: p.id, label: `${p.name} · ${formatUZS(p.price)}` }))} />
          </Field>
        </Show>
      </Show>
      <Show when={plan()}>
        {(p) => (
          <div class="text-[13px] text-muted-foreground">
            {hoursText(p().minutes)} · {p().validDays ? `действует ${p().validDays} дн.` : 'бессрочно'} · {p().zone ? `только «${p().zone}»` : 'на любых точках'}
          </div>
        )}
      </Show>
      <CustomerPicker value={customer()} onChange={setCustomer} required error={form.of('customerName', 'customerId')} />
      <Show when={plan() && price() > 0}>
        <PaymentPicker total={price()} value={choice()} onChange={setChoice} canDebt={false} />
      </Show>
      <Show when={payErr() || form.of('payments', 'debt')}>
        <div class="text-[13px] text-destructive">{payErr() ?? form.of('payments', 'debt')}</div>
      </Show>
    </Sheet>
  );
}

/**
 * Абонементы на кассе (как MembershipsSheet.tsx): кто сколько часов купил и сколько осталось, продажа и отмена с возвратом.
 * Живые данные (темы memberships, sessions): абонемент, проданный на другой кассе, и списанные при оплате часы — сразу.
 */
export default function MembershipsSheet(props: { onClose: () => void }) {
  const { can, user } = useAuth();
  const confirm = useConfirm();
  const { run } = useAction();
  const [q, setQ] = createSignal('');
  const data = createLiveQuery({ source: q, fetch: (text) => membershipsApi.listMemberships<Membership[]>(text), topics: ['memberships', 'sessions'] });
  const [selling, setSelling] = createSignal(false);
  const seller = () => can('session.close') && user()?.role !== 'owner';
  const list = () => data.data() ?? [];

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
    if (r) void data.refresh();
  };

  return (
    <>
      <Sheet title="Абонементы" onClose={props.onClose}>
        <div class="flex flex-wrap items-center gap-2">
          <SearchBox class="min-w-[200px] flex-1" placeholder="Имя или телефон клиента" value={q()} onInput={(e) => setQ(e.currentTarget.value)} aria-label="Поиск абонемента" />
          <Show when={seller()}>
            <Button tone="primary" icon="plus" onClick={() => setSelling(true)}>
              Продать
            </Button>
          </Show>
        </div>
        <Show when={!(data.loading() && !data.data())} fallback={<Skeleton lines={4} />}>
          <Show
            when={list().length > 0}
            fallback={
              <EmptyState
                icon="wallet"
                title={q() ? 'Ничего не нашлось' : 'Абонементов ещё не продавали'}
                text={q() ? undefined : 'Клиент платит сразу за пакет часов и тратит их частями: при оплате сессии выберите «Оплатить абонементом».'}
              />
            }
          >
            <div class={cardList}>
              <For each={list()}>
                {(m) => (
                  <div {...cardItem()} style={{ opacity: m.state === 'active' ? 1 : 0.65 }}>
                    <div class={itemMain}>
                      <div class={itemTitle}>{m.customerName}</div>
                      <div class={itemSub}>
                        {m.name}
                        {m.zone ? ` · «${m.zone}»` : ''} · куплен {formatDate(m.soldAt)}
                        {m.expiresAt ? ` · до ${formatDate(m.expiresAt)}` : ''}
                      </div>
                      <Show when={m.state === 'cancelled' && m.refundAmount > 0}>
                        <div class={itemSub}>возвращено {formatUZS(m.refundAmount)}</div>
                      </Show>
                    </div>
                    <div class={itemSide}>
                      <b class="tabular-nums">{hoursText(m.minutesLeft)}</b>
                      <Badge tone={STATE[m.state].tone}>{STATE[m.state].label}</Badge>
                    </div>
                    <Show when={can('session.void') && m.state !== 'cancelled' && m.minutesLeft > 0}>
                      <Menu label={`${m.name} — ${m.customerName}`} items={[{ label: 'Отменить с возвратом', icon: 'undo', danger: true, onClick: () => void cancel(m) }]} />
                    </Show>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </Show>
      </Sheet>
      <Show when={selling()}>
        <SellSheet
          onClose={() => setSelling(false)}
          onDone={() => {
            setSelling(false);
            void data.refresh();
          }}
        />
      </Show>
    </>
  );
}
