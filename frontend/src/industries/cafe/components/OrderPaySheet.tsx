import { useMemo, useState } from 'react';
import { useAuth } from '../../../shared/auth';
import { formatUZS } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import { Chips, Field, MoneyInput, NumberStepper, Segmented, Sheet, SheetActions, TotalDue, fieldMsg, formRow, lineLabel, lineRow, lineStack, lineValue, useAction, useFormError } from '../../../shared/ui';
import type { CafeOrder } from '../cafe.types';
import { PaymentPicker, buildSettlement, choiceError, debtPart, initialChoice, type PaymentChoice } from '../../../core/payments';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import * as cafeApi from '../cafe.api';
import { LoyaltyBlock, loyaltyBody, type LoyaltyChoice } from '../../../core/loyalty';

type DiscountMode = 'none' | 'p10' | 'p20' | 'custom';

/** Та же формула, что на сервере: процент от суммы, вверх до 100 сум */
function fromPercent(base: number, pct: number) {
  if (pct <= 0) return 0;
  return Math.min(base, Math.ceil((base * pct) / 100 / 100) * 100);
}

/** Счёт заказа: блюда − скидка → наличные / карта / долг / частями; деньги — в кассу смены */
/** Обслуживание: процент от суммы после скидки, до 100 сум — как на сервере */
function serviceFor(base: number, pct: number) {
  if (pct <= 0 || base <= 0) return 0;
  return Math.round((base * pct) / 100 / 100) * 100;
}

export default function OrderPaySheet({ order, servicePct = 0, onClose, onDone }: { order: CafeOrder; servicePct?: number; onClose: () => void; onDone: () => void }) {
  const { user, can } = useAuth();
  const { run, pending } = useAction();
  const form = useFormError();
  const [choice, setChoice] = useState<PaymentChoice>(initialChoice());
  const [dMode, setDMode] = useState<DiscountMode>('none');
  const [dPercent, setDPercent] = useState(0);
  const [dAmount, setDAmount] = useState<number | null>(null);
  const [dReason, setDReason] = useState('');
  // Чаевые официанту — сверх счёта, отдельным платежом; не выручка заведения
  const [tip, setTip] = useState<number | null>(null);
  const [tipMethod, setTipMethod] = useState<'cash' | 'card'>('cash');
  const [loyalty, setLoyalty] = useState<LoyaltyChoice>({ customerId: null, redeem: 0 });
  const items = order.items.filter((i) => i.status !== 'cancelled');
  const base = order.total;
  const discount = useMemo(() => {
    if (dMode === 'p10') return fromPercent(base, 10);
    if (dMode === 'p20') return fromPercent(base, 20);
    if (dMode === 'custom') return dPercent > 0 ? fromPercent(base, dPercent) : Math.min(base, dAmount ?? 0);
    return 0;
  }, [base, dMode, dPercent, dAmount]);
  // Баллы — как скидка до обслуживания (так же считает сервер)
  const pointsBase = Math.max(0, base - discount);
  const redeem = Math.min(loyalty.redeem, pointsBase);
  const service = serviceFor(base - discount - redeem, servicePct);
  const total = Math.max(0, base - discount - redeem) + service;
  const discountPct = base > 0 ? (discount / base) * 100 : 0;
  const discountErr =
    discount > 0 && dReason.trim().length < 2
      ? 'Укажите причину скидки'
      : discount > 0 && discountPct > (user?.discountLimitPct ?? 0) + 1e-9
        ? `Ваш лимит скидки — ${user?.discountLimitPct ?? 0}%`
        : null;
  const payErr = total > 0 ? choiceError(choice, total, can('debts.manage')) : null;
  const debt = total > 0 ? debtPart(choice, total) : 0;

  async function submit() {
    const { settlement, payRest } = total > 0 ? buildSettlement(choice, total) : { settlement: { payments: [] }, payRest: undefined };
    const body = {
      settlement,
      payRest,
      discount:
        discount > 0
          ? { ...(dMode === 'custom' && dPercent === 0 ? { amount: discount } : { percent: dMode === 'p10' ? 10 : dMode === 'p20' ? 20 : dPercent }), reason: dReason.trim() }
          : undefined,
      tip: tip && tip > 0 ? { amount: tip, method: tipMethod } : undefined,
      loyalty: loyaltyBody(loyalty.customerId ? { customerId: loyalty.customerId, redeem } : null),
    };
    const r = await run(() => cafeApi.payOrder(order.id, body), {
      success: tip ? `Оплата ${formatUZS(total)} и чаевые ${formatUZS(tip)} приняты` : `Оплата ${formatUZS(total)} принята`,
      onError: form.handle,
    });
    if (r) onDone();
  }

  return (
    <Sheet
      title={`Счёт — ${order.tableName ?? (order.label || 'с собой')}`}
      onClose={onClose}
      locked={pending}
      footer={
        <SheetActions
          onCancel={onClose}
          primaryText={debt > 0 && debt === total ? `В долг ${formatUZS(debt)}` : `Принять ${formatUZS(total)}`}
          tone={debt > 0 && debt === total ? 'warning' : 'success'}
          onPrimary={submit}
          loading={pending}
          disabled={!!discountErr || !!payErr}
        />
      }
    >
      <div className={lineStack}>
        {items.map((i) => (
          <div {...lineRow('sub')} key={i.id}>
            <span className={lineLabel}>
              {i.qty > 1 ? `${i.name} × ${i.qty}` : i.name}
              {i.options.length > 0 && <small className="text-muted-foreground"> · {i.options.map((x) => x.name).join(', ')}</small>}
            </span>
            <span className={lineValue}>{formatUZS(i.price * i.qty)}</span>
          </div>
        ))}
        {discount > 0 && (
          <div {...lineRow()}>
            <span className={lineLabel}>
              <Icon name="tag" size={16} /> Скидка
            </span>
            <span className={cn(lineValue, 'text-money-out')}>−{formatUZS(discount)}</span>
          </div>
        )}
        {redeem > 0 && (
          <div {...lineRow()}>
            <span className={lineLabel}>Баллы гостя</span>
            <span className={cn(lineValue, 'text-money-in')}>−{formatUZS(redeem)}</span>
          </div>
        )}
        {service > 0 && (
          <div {...lineRow()}>
            <span className={lineLabel}>Обслуживание {servicePct}%</span>
            <span className={lineValue}>{formatUZS(service)}</span>
          </div>
        )}
      </div>
      <TotalDue label="Итого к оплате" value={formatUZS(total)} />

      {can('discount.apply') && (
        <Card className="flex flex-col gap-2.5 px-3 py-2.5">
          <Field label="Скидка" error={form.of('discount')}>
            <Chips
              options={[
                { value: 'none', label: 'Нет' },
                { value: 'p10', label: '−10%' },
                { value: 'p20', label: '−20%' },
                { value: 'custom', label: 'Своя' },
              ]}
              value={dMode}
              onChange={(v) => {
                setDMode(v as DiscountMode);
                if (v !== 'custom') setDPercent(0);
              }}
            />
          </Field>
          {dMode === 'custom' && (
            <div className={formRow}>
              <Field label="Процент">
                <NumberStepper value={dPercent ? String(dPercent) : ''} onChange={(v) => { setDPercent(Math.min(100, Number(v) || 0)); setDAmount(null); }} min={0} max={100} step={5} suffix="%" label="Процент скидки" />
              </Field>
              <Field label="или сумма">
                <MoneyInput value={dAmount} onChange={(v) => { setDAmount(v); setDPercent(0); }} />
              </Field>
            </div>
          )}
          {dMode !== 'none' && (
            <Field label="Причина *" error={discountErr ?? form.of('reason')} hint={`Ваш лимит скидки — ${user?.discountLimitPct ?? 0}%`}>
              <Input type="text" value={dReason} maxLength={200} placeholder="Постоянный гость…" onChange={(e) => setDReason(e.target.value)} />
            </Field>
          )}
        </Card>
      )}

      <LoyaltyBlock customerId={null} base={pointsBase} paidMoney={total} value={loyalty} onChange={setLoyalty} />

      <Card className="flex flex-col gap-2.5 px-3 py-2.5">
        <Field label="Чаевые официанту" hint={order.waiterName ? `Запишутся на ${order.waiterName}. В кассе, но не в выручке — выдаются официанту из кассы.` : 'В кассе, но не в выручке — выдаются официанту из кассы.'} error={form.of('tip', 'amount')}>
          <div className={formRow}>
            <MoneyInput value={tip} onChange={setTip} placeholder="0" />
            <Segmented block value={tipMethod} onChange={setTipMethod} options={[{ value: 'cash', label: 'Наличные' }, { value: 'card', label: 'Карта' }]} />
          </div>
        </Field>
        {!!tip && tip > 0 && <div className="text-[13px] text-muted-foreground">Всего с гостя: <b className="text-foreground">{formatUZS(total + tip)}</b></div>}
      </Card>

      {total > 0 && <PaymentPicker total={total} value={choice} onChange={setChoice} canDebt={can('debts.manage')} overrideError={form.of('overrideReason')} debtError={form.of('debt')} />}
      {payErr && <div className={fieldMsg}>{payErr}</div>}
      {form.of('payments', 'customerName', 'phone') && <div className={fieldMsg}>{form.of('payments', 'customerName', 'phone')}</div>}
    </Sheet>
  );
}
