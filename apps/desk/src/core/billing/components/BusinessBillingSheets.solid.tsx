/** @jsxImportSource solid-js */
import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from 'solid-js';
import { addDays, formatDate, formatUZS, plural, todayISO } from '../../../shared/format';
import DatePicker from '../../../solid/shared/DatePicker.solid';
import { Chips, EmptyState, Field, MoneyInput, NumberStepper, Sheet, SheetActions, Skeleton, Switch, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction, useFormError } from '../../../solid/shared/ui';
import { intRange, money } from '../../../shared/validate';
import type { Subscription } from '../../../shared/types';
import { Input, NativeSelect } from '../../../solid/components/ui/parts.solid';
import SubscriptionNow from './SubscriptionNow.solid';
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
export function PaymentSheet(props: { business: BillingBusiness; onClose: () => void; onSaved: () => void }) {
  const { run, pending } = useAction();
  const [plans, setPlans] = createSignal<BillingPlan[] | null>(null);
  const [history, setHistory] = createSignal<BillingPayment[] | null>(null);
  const [quote, setQuote] = createSignal<Quote | null>(null);
  const [planId, setPlanId] = createSignal<number | null>(props.business.planId);
  const [months, setMonths] = createSignal('1');
  const [amount, setAmount] = createSignal<number | null>(null);
  // Сумму подставляем из тарифа, пока её не правили руками
  const [touched, setTouched] = createSignal(false);
  const [note, setNote] = createSignal('');
  let alive = true;
  onCleanup(() => (alive = false));

  onMount(() => {
    const b = props.business;
    rpc.platform.billing
      .get()
      .then((d) => {
        if (!alive) return;
        const list = d.plans.filter((p) => p.isActive || p.id === b.planId);
        setPlans(list);
        setPlanId((cur) => cur ?? list[0]?.id ?? null);
      })
      .catch(() => alive && setPlans([]));
    rpc.platform.billing
      .quote({ businessId: b.id })
      .then((d) => alive && setQuote(d))
      .catch(() => undefined);
    rpc.platform.billing
      .payments({ businessId: b.id })
      .then((d) => alive && setHistory(d))
      .catch(() => alive && setHistory([]));
  });

  const plan = () => plans()?.find((p) => p.id === planId()) ?? null;
  const m = () => Number(months());
  // Цена по модулям (ядро + включённые модули), если заданы: год вперёд — по цене нескольких месяцев; иначе — по тарифу
  const byModules = () => {
    const q = quote();
    return q?.priced ? (m() === 12 ? q.year : q.month * m()) : null;
  };
  createEffect(
    on([plan, m, touched, byModules], ([p, n, t, bm]) => {
      if (t || !Number.isInteger(n) || n <= 0) return;
      if (bm !== null) setAmount(bm);
      else if (p) setAmount(p.price * n);
    }),
  );

  const form = useFormError(() => [
    ['months', intRange(months(), 1, 36, 'Срок — от 1 до 36 месяцев')],
    ['amount', money(amount(), 'Укажите сумму оплаты', 0)],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const r = await run(
      () => rpc.platform.billing.recordPayment({ businessId: props.business.id, planId: planId(), months: m(), amount: amount() ?? 0, note: note().trim() }),
      { success: 'Оплата принята, срок продлён', onError: form.handle },
    );
    if (r) props.onSaved();
  }
  const amountHint = () => {
    const bm = byModules();
    const n = m() || 1;
    if (bm !== null) return `По модулям бизнеса за ${monthsText(n)}: ${formatUZS(bm)}${m() === 12 ? ' (год вперёд со скидкой)' : ''}`;
    const p = plan();
    return p ? `По тарифу за ${monthsText(n)}: ${formatUZS(p.price * n)}` : undefined;
  };

  return (
    <Sheet
      title={`Оплата подписки · ${props.business.name}`}
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onClose} primaryText="Принять оплату" onPrimary={submit} loading={pending()} disabled={!plans()} />}
    >
      <SubscriptionNow subscription={props.business.subscription} />
      <Show when={plans()} fallback={<Skeleton lines={3} />}>
        {(list) => (
          <>
            <Show when={list().length > 0}>
              <Field label="Тариф" error={form.of('planId')}>
                <NativeSelect value={planId() ?? ''} onChange={(e) => setPlanId(e.currentTarget.value ? Number(e.currentTarget.value) : null)}>
                  <option value="">Без тарифа</option>
                  <For each={list()}>
                    {(p) => (
                      <option value={p.id}>
                        {p.name} · {formatUZS(p.price)} в месяц
                      </option>
                    )}
                  </For>
                </NativeSelect>
              </Field>
            </Show>
            <Field label="На сколько месяцев *" error={form.of('months')}>
              <NumberStepper value={months()} onChange={setMonths} min={1} max={36} suffix="мес." label="Срок, месяцев" />
            </Field>
            <Chips
              value={months()}
              onChange={setMonths}
              options={[
                { value: '1', label: '1 месяц' },
                { value: '3', label: '3 месяца' },
                { value: '6', label: 'Полгода' },
                { value: '12', label: 'Год' },
              ]}
            />
            <Field label="Сколько оплачено *" hint={amountHint()} error={form.of('amount')}>
              <MoneyInput
                value={amount()}
                onChange={(v) => {
                  setTouched(true);
                  setAmount(v);
                }}
              />
            </Field>
            <Field label="Заметка" hint="Как оплатили: наличные, перевод, номер чека" error={form.of('note')}>
              <Input type="text" value={note()} maxLength={300} onInput={(e) => setNote(e.currentTarget.value)} />
            </Field>
          </>
        )}
      </Show>
      <Show when={history()?.length}>
        <div class="text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">Прошлые оплаты</div>
        <div class={cardList}>
          <For each={history()!.slice(0, 6)}>
            {(p) => (
              <div {...cardItem()}>
                <div class={itemMain}>
                  <div class={itemTitle}>
                    {monthsText(p.months)}
                    {p.planName ? ` · ${p.planName}` : ''}
                  </div>
                  <div class={itemSub}>
                    {formatDate(p.periodFrom)} — {formatDate(p.periodTo)}
                    {p.note ? ` · ${p.note}` : ''}
                  </div>
                </div>
                <div class={itemSide}>
                  <b class="tabular-nums">{formatUZS(p.amount)}</b>
                </div>
              </div>
            )}
          </For>
        </div>
      </Show>
      <Show when={history() && history()!.length === 0 && plans()}>
        <EmptyState icon="wallet" title="Оплат ещё не было" text="Первая оплата отсчитывает срок от сегодняшнего дня." />
      </Show>
    </Sheet>
  );
}

/** Доступ без оплаты: продлить пробный период или снять ограничение по сроку (свои и партнёрские бизнесы) */
export function AccessSheet(props: { business: BillingBusiness; onClose: () => void; onSaved: () => void }) {
  const { run, pending } = useAction();
  const wasFree = props.business.subscription.state === 'free';
  const [free, setFree] = createSignal(wasFree);
  const [trialUntil, setTrialUntil] = createSignal('');
  const today = todayISO();
  async function submit() {
    const body: { free?: boolean; trialUntil?: string } = {};
    if (free() !== wasFree) body.free = free();
    if (!free() && trialUntil()) body.trialUntil = trialUntil();
    if (body.free === undefined && !body.trialUntil) {
      props.onClose();
      return;
    }
    const r = await run(() => rpc.platform.billing.setAccess({ businessId: props.business.id, ...body }), { success: 'Доступ изменён' });
    if (r) props.onSaved();
  }
  return (
    <Sheet
      title={`Доступ без оплаты · ${props.business.name}`}
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onClose} primaryText="Сохранить" onPrimary={submit} loading={pending()} />}
    >
      <SubscriptionNow subscription={props.business.subscription} />
      <Switch checked={free()} onChange={setFree} label="Без ограничения по сроку" description="Для своих и партнёрских бизнесов: подписка не нужна, напоминаний нет" />
      <Show when={!free()}>
        <Field label="Пробный период до" hint="Включительно. Пусто — срок не меняется">
          <DatePicker value={trialUntil()} onChange={setTrialUntil} min={today} max={addDays(today, 365)} placeholder="Выберите день" ariaLabel="Пробный период до" />
        </Field>
        <Chips
          value={trialUntil()}
          onChange={setTrialUntil}
          options={[
            { value: addDays(today, 7), label: '+7 дней' },
            { value: addDays(today, 14), label: '+14 дней' },
            { value: addDays(today, 30), label: '+30 дней' },
          ]}
        />
      </Show>
    </Sheet>
  );
}
