import { useEffect, useState } from 'react';
import { addDays, formatDate, formatUZS, plural, todayISO } from '../../../shared/format';
import DatePicker from '../../../shared/DatePicker';
import { Chips, EmptyState, Field, MoneyInput, NumberStepper, Sheet, SheetActions, Skeleton, Switch, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction, useFormError } from '../../../shared/ui';
import { intRange, money } from '../../../shared/validate';
import type { Subscription } from '../../../shared/types';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import SubscriptionNow from './SubscriptionNow';
import type { BillingPayment, BillingPlan, Quote } from '../billing.types';
import { rpc } from '../../../shared/rpc';

/** Что администратору системы нужно знать о бизнесе, чтобы принять оплату или изменить доступ */
export interface BillingBusiness {
  id: number;
  name: string;
  subscription: Subscription;
  planId: number | null;
  paidUntil: string | null;
}

const monthsText = (n: number) => `${n} ${plural(n, 'месяц', 'месяца', 'месяцев')}`;

/** Принять оплату подписки: тариф, срок и сумма. Срок продлевается от конца оплаченного периода */
export function PaymentSheet({ business, onClose, onSaved }: { business: BillingBusiness; onClose: () => void; onSaved: () => void }) {
  const { run, pending } = useAction();
  const [plans, setPlans] = useState<BillingPlan[] | null>(null);
  const [history, setHistory] = useState<BillingPayment[] | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [planId, setPlanId] = useState<number | null>(business.planId);
  const [months, setMonths] = useState('1');
  const [amount, setAmount] = useState<number | null>(null);
  // Сумму подставляем из тарифа, пока её не правили руками
  const [touched, setTouched] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    let alive = true;
    rpc.platform.billing
      .get()
      .then((d) => {
        if (!alive) return;
        const list = d.plans.filter((p) => p.isActive || p.id === business.planId);
        setPlans(list);
        setPlanId((cur) => cur ?? list[0]?.id ?? null);
      })
      .catch(() => alive && setPlans([]));
    rpc.platform.billing
      .quote({ businessId: business.id })
      .then((d) => alive && setQuote(d))
      .catch(() => undefined);
    rpc.platform.billing
      .payments({ businessId: business.id })
      .then((d) => alive && setHistory(d))
      .catch(() => alive && setHistory([]));
    return () => {
      alive = false;
    };
  }, [business.id, business.planId]);

  const plan = plans?.find((p) => p.id === planId) ?? null;
  const m = Number(months);
  // Цена по модулям (ядро + включённые модули), если заданы: год вперёд — по цене нескольких месяцев; иначе — по тарифу
  const byModules = quote?.priced ? (m === 12 ? quote.year : quote.month * m) : null;
  useEffect(() => {
    if (touched || !Number.isInteger(m) || m <= 0) return;
    if (byModules !== null) setAmount(byModules);
    else if (plan) setAmount(plan.price * m);
  }, [plan, m, touched, byModules]);

  const form = useFormError([
    ['months', intRange(months, 1, 36, 'Срок — от 1 до 36 месяцев')],
    ['amount', money(amount, 'Укажите сумму оплаты', 0)],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const r = await run(() => rpc.platform.billing.recordPayment({ businessId: business.id, planId, months: m, amount: amount ?? 0, note: note.trim() }), {
      success: 'Оплата принята, срок продлён',
      onError: form.handle,
    });
    if (r) onSaved();
  }

  return (
    <Sheet
      title={`Оплата подписки · ${business.name}`}
      onClose={onClose}
      locked={pending}
      footer={<SheetActions onCancel={onClose} primaryText="Принять оплату" onPrimary={submit} loading={pending} disabled={!plans} />}
    >
      <SubscriptionNow subscription={business.subscription} />
      {!plans ? (
        <Skeleton lines={3} />
      ) : (
        <>
          {plans.length > 0 && (
            <Field label="Тариф" error={form.of('planId')}>
              <NativeSelect value={planId ?? ''} onChange={(e) => setPlanId(e.target.value ? Number(e.target.value) : null)}>
                <option value="">Без тарифа</option>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {formatUZS(p.price)} в месяц
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
          <Field label="На сколько месяцев *" error={form.of('months')}>
            <NumberStepper value={months} onChange={setMonths} min={1} max={36} suffix="мес." label="Срок, месяцев" />
          </Field>
          <Chips
            value={months}
            onChange={setMonths}
            options={[
              { value: '1', label: '1 месяц' },
              { value: '3', label: '3 месяца' },
              { value: '6', label: 'Полгода' },
              { value: '12', label: 'Год' },
            ]}
          />
          <Field label="Сколько оплачено *" hint={byModules !== null ? `По модулям бизнеса за ${monthsText(m || 1)}: ${formatUZS(byModules)}${m === 12 ? ' (год вперёд со скидкой)' : ''}` : plan ? `По тарифу за ${monthsText(m || 1)}: ${formatUZS(plan.price * (m || 1))}` : undefined} error={form.of('amount')}>
            <MoneyInput
              value={amount}
              onChange={(v) => {
                setTouched(true);
                setAmount(v);
              }}
            />
          </Field>
          <Field label="Заметка" hint="Как оплатили: наличные, перевод, номер чека" error={form.of('note')}>
            <Input type="text" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </>
      )}
      {history && history.length > 0 && (
        <>
          <div className="text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">Прошлые оплаты</div>
          <div className={cardList}>
            {history.slice(0, 6).map((p) => (
              <div {...cardItem()} key={p.id}>
                <div className={itemMain}>
                  <div className={itemTitle}>
                    {monthsText(p.months)}
                    {p.planName ? ` · ${p.planName}` : ''}
                  </div>
                  <div className={itemSub}>
                    {formatDate(p.periodFrom)} — {formatDate(p.periodTo)}
                    {p.note ? ` · ${p.note}` : ''}
                  </div>
                </div>
                <div className={itemSide}>
                  <b className="tabular-nums">{formatUZS(p.amount)}</b>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      {history && history.length === 0 && plans && <EmptyState icon="wallet" title="Оплат ещё не было" text="Первая оплата отсчитывает срок от сегодняшнего дня." />}
    </Sheet>
  );
}

/** Доступ без оплаты: продлить пробный период или снять ограничение по сроку (свои и партнёрские бизнесы) */
export function AccessSheet({ business, onClose, onSaved }: { business: BillingBusiness; onClose: () => void; onSaved: () => void }) {
  const { run, pending } = useAction();
  const wasFree = business.subscription.state === 'free';
  const [free, setFree] = useState(wasFree);
  const [trialUntil, setTrialUntil] = useState('');
  const today = todayISO();
  async function submit() {
    const body: { free?: boolean; trialUntil?: string } = {};
    if (free !== wasFree) body.free = free;
    if (!free && trialUntil) body.trialUntil = trialUntil;
    if (body.free === undefined && !body.trialUntil) {
      onClose();
      return;
    }
    const r = await run(() => rpc.platform.billing.setAccess({ businessId: business.id, ...body }), { success: 'Доступ изменён' });
    if (r) onSaved();
  }
  return (
    <Sheet title={`Доступ без оплаты · ${business.name}`} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Сохранить" onPrimary={submit} loading={pending} />}>
      <SubscriptionNow subscription={business.subscription} />
      <Switch
        checked={free}
        onChange={setFree}
        label="Без ограничения по сроку"
        description="Для своих и партнёрских бизнесов: подписка не нужна, напоминаний нет"
      />
      {!free && (
        <>
          <Field label="Пробный период до" hint="Включительно. Пусто — срок не меняется">
            <DatePicker value={trialUntil} onChange={setTrialUntil} min={today} max={addDays(today, 365)} placeholder="Выберите день" ariaLabel="Пробный период до" />
          </Field>
          <Chips
            value={trialUntil}
            onChange={setTrialUntil}
            options={[
              { value: addDays(today, 7), label: '+7 дней' },
              { value: addDays(today, 14), label: '+14 дней' },
              { value: addDays(today, 30), label: '+30 дней' },
            ]}
          />
        </>
      )}
    </Sheet>
  );
}
