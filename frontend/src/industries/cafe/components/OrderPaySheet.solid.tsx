/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatUZS } from '../../../shared/format';
import LoyaltyBlock from '../../../core/loyalty/components/LoyaltyBlock.solid';
import { loyaltyBody } from '../../../core/loyalty/loyalty.model';
import type { LoyaltyChoice } from '../../../core/loyalty/loyalty.types';
import PaymentPicker from '../../../core/payments/components/PaymentPicker.solid';
import { buildSettlement, choiceError, debtPart, initialChoice, type PaymentChoice } from '../../../core/payments/payments.choice';
import { useAuth } from '../../../solid/shared/auth';
import { Icon } from '../../../solid/shared/icons.solid';
import { Card, Input } from '../../../solid/components/ui/parts.solid';
import { Chips, Field, MoneyInput, NumberStepper, Segmented, Sheet, SheetActions, TotalDue, fieldMsg, formRow, lineLabel, lineRow, lineStack, lineValue, useAction, useFormError } from '../../../solid/shared/ui';
import type { CafeOrder } from '../cafe.types';
import { fromPercent, serviceFor } from '../cafe.order';
import * as cafeApi from '../cafe.api';

type DiscountMode = 'none' | 'p10' | 'p20' | 'custom';

/**
 * Счёт заказа (как OrderPaySheet.tsx): блюда − скидка − баллы + обслуживание → наличные / карта / долг / частями; чаевые
 * официанту отдельно, сверх счёта. Деньги — в кассу смены.
 */
export default function OrderPaySheet(props: { order: CafeOrder; servicePct?: number; onClose: () => void; onDone: () => void }) {
  const { user, can } = useAuth();
  const { run, pending } = useAction();
  const form = useFormError();
  const [choice, setChoice] = createSignal<PaymentChoice>(initialChoice());
  const [dMode, setDMode] = createSignal<DiscountMode>('none');
  const [dPercent, setDPercent] = createSignal(0);
  const [dAmount, setDAmount] = createSignal<number | null>(null);
  const [dReason, setDReason] = createSignal('');
  // Чаевые официанту — сверх счёта, отдельным платежом; не выручка заведения
  const [tip, setTip] = createSignal<number | null>(null);
  const [tipMethod, setTipMethod] = createSignal<'cash' | 'card'>('cash');
  const [loyalty, setLoyalty] = createSignal<LoyaltyChoice>({ customerId: null, redeem: 0 });
  const servicePct = () => props.servicePct ?? 0;
  const items = () => props.order.items.filter((i) => i.status !== 'cancelled');
  const base = () => props.order.total;
  const discount = () => {
    const b = base();
    if (dMode() === 'p10') return fromPercent(b, 10);
    if (dMode() === 'p20') return fromPercent(b, 20);
    if (dMode() === 'custom') return dPercent() > 0 ? fromPercent(b, dPercent()) : Math.min(b, dAmount() ?? 0);
    return 0;
  };
  // Баллы — как скидка до обслуживания (так же считает сервер)
  const pointsBase = () => Math.max(0, base() - discount());
  const redeem = () => Math.min(loyalty().redeem, pointsBase());
  const service = () => serviceFor(base() - discount() - redeem(), servicePct());
  const total = () => Math.max(0, base() - discount() - redeem()) + service();
  const discountErr = () => {
    const pct = base() > 0 ? (discount() / base()) * 100 : 0;
    const limit = user()?.discountLimitPct ?? 0;
    return discount() > 0 && dReason().trim().length < 2 ? 'Укажите причину скидки' : discount() > 0 && pct > limit + 1e-9 ? `Ваш лимит скидки — ${limit}%` : null;
  };
  const payErr = () => (total() > 0 ? choiceError(choice(), total(), can('debts.manage')) : null);
  const debt = () => (total() > 0 ? debtPart(choice(), total()) : 0);

  async function submit() {
    const t = total();
    const { settlement, payRest } = t > 0 ? buildSettlement(choice(), t) : { settlement: { payments: [] }, payRest: undefined };
    const d = discount();
    const body = {
      settlement,
      payRest,
      discount: d > 0 ? { ...(dMode() === 'custom' && dPercent() === 0 ? { amount: d } : { percent: dMode() === 'p10' ? 10 : dMode() === 'p20' ? 20 : dPercent() }), reason: dReason().trim() } : undefined,
      tip: tip() && tip()! > 0 ? { amount: tip(), method: tipMethod() } : undefined,
      loyalty: loyaltyBody(loyalty().customerId ? { customerId: loyalty().customerId!, redeem: redeem() } : null),
    };
    const r = await run(() => cafeApi.payOrder(props.order.id, body), {
      success: tip() ? `Оплата ${formatUZS(t)} и чаевые ${formatUZS(tip()!)} приняты` : `Оплата ${formatUZS(t)} принята`,
      onError: form.handle,
    });
    if (r) props.onDone();
  }

  return (
    <Sheet
      title={`Счёт — ${props.order.tableName ?? (props.order.label || 'с собой')}`}
      onClose={props.onClose}
      locked={pending()}
      footer={
        <SheetActions
          onCancel={props.onClose}
          primaryText={debt() > 0 && debt() === total() ? `В долг ${formatUZS(debt())}` : `Принять ${formatUZS(total())}`}
          tone={debt() > 0 && debt() === total() ? 'warning' : 'success'}
          onPrimary={submit}
          loading={pending()}
          disabled={!!discountErr() || !!payErr()}
        />
      }
    >
      <div class={lineStack}>
        <For each={items()}>
          {(i) => (
            <div {...lineRow('sub')}>
              <span class={lineLabel}>
                {i.qty > 1 ? `${i.name} × ${i.qty}` : i.name}
                <Show when={i.options.length > 0}>
                  <small class="text-muted-foreground"> · {i.options.map((x) => x.name).join(', ')}</small>
                </Show>
              </span>
              <span class={lineValue}>{formatUZS(i.price * i.qty)}</span>
            </div>
          )}
        </For>
        <Show when={discount() > 0}>
          <div {...lineRow()}>
            <span class={lineLabel}>
              <Icon name="tag" size={16} /> Скидка
            </span>
            <span class={cn(lineValue, 'text-money-out')}>−{formatUZS(discount())}</span>
          </div>
        </Show>
        <Show when={redeem() > 0}>
          <div {...lineRow()}>
            <span class={lineLabel}>Баллы гостя</span>
            <span class={cn(lineValue, 'text-money-in')}>−{formatUZS(redeem())}</span>
          </div>
        </Show>
        <Show when={service() > 0}>
          <div {...lineRow()}>
            <span class={lineLabel}>Обслуживание {servicePct()}%</span>
            <span class={lineValue}>{formatUZS(service())}</span>
          </div>
        </Show>
      </div>
      <TotalDue label="Итого к оплате" value={formatUZS(total())} />

      <Show when={can('discount.apply')}>
        <Card class="flex flex-col gap-2.5 px-3 py-2.5">
          <Field label="Скидка" error={form.of('discount')}>
            <Chips
              options={[
                { value: 'none', label: 'Нет' },
                { value: 'p10', label: '−10%' },
                { value: 'p20', label: '−20%' },
                { value: 'custom', label: 'Своя' },
              ]}
              value={dMode()}
              onChange={(v) => {
                setDMode(v as DiscountMode);
                if (v !== 'custom') setDPercent(0);
              }}
            />
          </Field>
          <Show when={dMode() === 'custom'}>
            <div class={formRow}>
              <Field label="Процент">
                <NumberStepper
                  value={dPercent() ? String(dPercent()) : ''}
                  onChange={(v) => {
                    setDPercent(Math.min(100, Number(v) || 0));
                    setDAmount(null);
                  }}
                  min={0}
                  max={100}
                  step={5}
                  suffix="%"
                  label="Процент скидки"
                />
              </Field>
              <Field label="или сумма">
                <MoneyInput
                  value={dAmount()}
                  onChange={(v) => {
                    setDAmount(v);
                    setDPercent(0);
                  }}
                />
              </Field>
            </div>
          </Show>
          <Show when={dMode() !== 'none'}>
            <Field label="Причина *" error={discountErr() ?? form.of('reason')} hint={`Ваш лимит скидки — ${user()?.discountLimitPct ?? 0}%`}>
              <Input type="text" value={dReason()} maxLength={200} placeholder="Постоянный гость…" onInput={(e) => setDReason(e.currentTarget.value)} />
            </Field>
          </Show>
        </Card>
      </Show>

      <LoyaltyBlock customerId={null} base={pointsBase()} paidMoney={total()} value={loyalty()} onChange={setLoyalty} />

      <Card class="flex flex-col gap-2.5 px-3 py-2.5">
        <Field
          label="Чаевые официанту"
          hint={props.order.waiterName ? `Запишутся на ${props.order.waiterName}. В кассе, но не в выручке — выдаются официанту из кассы.` : 'В кассе, но не в выручке — выдаются официанту из кассы.'}
          error={form.of('tip', 'amount')}
        >
          <div class={formRow}>
            <MoneyInput value={tip()} onChange={setTip} placeholder="0" />
            <Segmented
              block
              value={tipMethod()}
              onChange={setTipMethod}
              options={[
                { value: 'cash', label: 'Наличные' },
                { value: 'card', label: 'Карта' },
              ]}
            />
          </div>
        </Field>
        <Show when={!!tip() && tip()! > 0}>
          <div class="text-[13px] text-muted-foreground">
            Всего с гостя: <b class="text-foreground">{formatUZS(total() + tip()!)}</b>
          </div>
        </Show>
      </Card>

      <Show when={total() > 0}>
        <PaymentPicker total={total()} value={choice()} onChange={setChoice} canDebt={can('debts.manage')} overrideError={form.of('overrideReason')} debtError={form.of('debt')} />
      </Show>
      <Show when={payErr()}>
        <div class={fieldMsg}>{payErr()}</div>
      </Show>
      <Show when={form.of('payments', 'customerName', 'phone')}>
        <div class={fieldMsg}>{form.of('payments', 'customerName', 'phone')}</div>
      </Show>
    </Sheet>
  );
}
