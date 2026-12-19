/** @jsxImportSource solid-js */
import { createEffect, createSignal, For, on, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { api, ApiError } from '../../../../shared/api';
import { serverNow } from '../../../../shared/clock';
import { formatDuration, formatUZS, itemQtyLabel } from '../../../../shared/format';
import LoyaltyBlock from '../../../../core/loyalty/components/LoyaltyBlock.solid';
import { loyaltyBody } from '../../../../core/loyalty/loyalty.model';
import type { LoyaltyChoice } from '../../../../core/loyalty/loyalty.types';
import PaymentPicker from '../../../../core/payments/components/PaymentPicker.solid';
import { buildSettlement, choiceError, debtPart, initialChoice, type PaymentChoice } from '../../../../core/payments/payments.choice';
import { useAuth } from '../../../../solid/shared/auth';
import { createLiveQuery } from '../../../../solid/shared/hooks';
import { Icon } from '../../../../solid/shared/icons.solid';
import { Card, Input, Switch } from '../../../../solid/components/ui/parts.solid';
import { Button, Chips, ErrorState, Field, MoneyInput, NumberStepper, Segmented, Sheet, SheetActions, Skeleton, TotalDue, fieldMsg, formRow, lineLabel, lineRow, lineStack, lineValue, useAction, useFormError } from '../../../../solid/shared/ui';
import MembershipPay from '../../memberships/components/MembershipPay.solid';
import { coverage, hoursText } from '../../memberships/memberships.model';
import type { Membership } from '../../memberships/memberships.types';
import { FORGOTTEN_AFTER_MIN, liveSession, sessionForgotten } from '../stations.billing';
import type { ActiveSession, BarSale } from '../stations.types';
import { SESSION_TOPICS } from './SessionSheet.solid';

interface Preview {
  minutes: number;
  startedAt: string;
  pausedSeconds: number;
  plannedMinutes: number | null;
  packageName: string | null;
  amount: number;
  /** Сумма за время при досрочном завершении (по факту, не дороже купленного); null — не применимо */
  earlyAmount: number | null;
  hourlyRate: number;
  barAmount: number;
  barSales: BarSale[];
  totalAmount: number;
  paidAmount: number;
  debtAmount: number;
  customerId: number | null;
  customerName: string | null;
  customerDiscountPct: number;
  serverNow: string;
}

/** Черновой счёт из уже известных данных карточки: окно оплаты открывается сразу, сервер потом уточняет цифры */
function seedPreview(s: ActiveSession & { barSales?: BarSale[] }): Preview {
  const now = serverNow();
  const live = liveSession(s, now);
  return {
    minutes: live.minutes,
    startedAt: s.startedAt,
    pausedSeconds: s.pausedSeconds,
    plannedMinutes: s.plannedMinutes,
    packageName: s.packageName,
    amount: live.timeAmount,
    earlyAmount: live.earlyAmount,
    hourlyRate: s.hourlyRate,
    barAmount: s.barAmount,
    barSales: s.barSales ?? [],
    totalAmount: live.timeAmount + s.barAmount,
    paidAmount: s.paidAmount,
    debtAmount: s.debtAmount,
    customerId: s.customerId,
    customerName: s.customerName,
    customerDiscountPct: s.customerDiscountPct,
    serverNow: new Date(now).toISOString(),
  };
}

type DiscountMode = 'none' | 'p10' | 'p20' | 'free' | 'custom';

/** Та же формула, что на сервере: процент от (время + бар), вверх до 100 сум */
function discountFromPercent(base: number, pct: number) {
  if (pct <= 0) return 0;
  return Math.min(base, Math.ceil((base * pct) / 100 / 100) * 100);
}

/**
 * Оплата при завершении (как PaymentSheet.tsx): сумма, скидка с обязательной причиной, баллы, абонемент, досрочно по факту,
 * наличные / карта / долг / смешанно и «Итого к оплате». Сессия не закрывается молча; длинную — только с подтверждением.
 * Счёт живой (темы sessions, stations, sales): снек, добавленный на стол, пока открыто окно, сразу попадает в счёт —
 * раньше счёт был таким, каким его загрузили при открытии.
 */
export default function PaymentSheet(props: { sessionId: number; stationName: string; seed?: (ActiveSession & { barSales?: BarSale[] }) | null; onClose: () => void; onDone: () => void }) {
  const { user, can, hasModule } = useAuth();
  const { run, pending } = useAction();
  const q = createLiveQuery({ fetch: () => api<Preview>(`/api/sessions/${props.sessionId}/preview`), topics: SESSION_TOPICS });
  if (props.seed) q.setData(seedPreview(props.seed));
  // Принять оплату можно только по счёту сервера: черновик из карточки лишь показывает цифры без ожидания
  const fresh = () => q.updatedAt() !== null;
  const [choice, setChoice] = createSignal<PaymentChoice>(initialChoice());
  const [dMode, setDMode] = createSignal<DiscountMode>('none');
  const [dPercent, setDPercent] = createSignal(0);
  const [dAmount, setDAmount] = createSignal<number | null>(null);
  const [dReason, setDReason] = createSignal('');
  const [override, setOverride] = createSignal<number | null>(null);
  const [showOverride, setShowOverride] = createSignal(false);
  const [refundMethod, setRefundMethod] = createSignal<'cash' | 'card'>('cash');
  const [note, setNote] = createSignal('');
  const [emergencyReason, setEmergencyReason] = createSignal('');
  // Клиент уходит раньше купленного времени: время по факту, разница — ему
  const [early, setEarly] = createSignal(false);
  // Время оплачивается часами абонемента клиента (бар — деньгами)
  const [membership, setMembership] = createSignal<Membership | null>(null);
  // Баллы клиента: списание — как скидка «Баллы» на то, что ещё не оплачено (до абонемента — как на сервере)
  const [loyalty, setLoyalty] = createSignal<LoyaltyChoice>({ customerId: null, redeem: 0 });
  /** Длинную сессию нельзя закрыть одним нажатием: 13.11 так ушло 1 399 500 сум за 46 часов */
  const [longOk, setLongOk] = createSignal(false);
  /** Окно открыли до 6 часов, а оплату нажали после: сервер попросил подтверждение — показываем его */
  const [longByServer, setLongByServer] = createSignal(false);

  const isManager = () => user()?.role === 'owner' || user()?.role === 'admin';
  // Владелец закрывает сессию только как аварийную остановку — с обязательной причиной
  const emergency = () => user()?.role === 'owner';
  const form = useFormError(() => [['emergencyReason', emergency() && emergencyReason().trim().length < 3 && 'Укажите причину остановки — минимум 3 символа']]);
  const title = () => `${emergency() ? 'Аварийная остановка' : 'Оплата'} — ${props.stationName}`;

  // Клиент и его скидка по умолчанию подставляются один раз — из черновика или из ответа сервера
  let defaultsApplied = false;
  createEffect(
    on(q.data, (d) => {
      if (!d || defaultsApplied) return;
      defaultsApplied = true;
      if (d.customerId) setChoice((c) => ({ ...c, customer: { customerId: d.customerId!, customerName: d.customerName ?? '', phone: '' } }));
      else if (d.customerName) setChoice((c) => ({ ...c, customer: { customerName: d.customerName ?? '', phone: '' } }));
      if (d.customerDiscountPct > 0 && can('discount.apply')) {
        setDMode('custom');
        setDPercent(d.customerDiscountPct);
        setDReason('Скидка клиента');
      }
    }),
  );

  const calc = () => {
    const p = q.data();
    if (!p) return null;
    const canEarly = p.earlyAmount !== null && p.earlyAmount < p.amount;
    const time = override() ?? (early() && canEarly ? p.earlyAmount! : p.amount);
    const base = time + p.barAmount;
    let discount = 0;
    if (dMode() === 'p10') discount = discountFromPercent(base, 10);
    else if (dMode() === 'p20') discount = discountFromPercent(base, 20);
    else if (dMode() === 'free') discount = base;
    else if (dMode() === 'custom') discount = dPercent() > 0 ? discountFromPercent(base, dPercent()) : Math.min(base, dAmount() ?? 0);
    const afterDiscount = Math.max(0, base - discount);
    const pointsBase = Math.max(0, afterDiscount - p.paidAmount - p.debtAmount);
    const redeem = Math.min(loyalty().redeem, pointsBase);
    const total = afterDiscount - redeem;
    // Абонемент покрывает долю времени за списанные минуты — не больше, чем осталось оплатить (как на сервере)
    const m = membership();
    const covered = m ? coverage({ minutesPlayed: p.minutes, minutesLeft: m.minutesLeft, timeAmount: time, maxAmount: Math.max(0, total - p.paidAmount - p.debtAmount) }) : null;
    const toPay = total - p.paidAmount - p.debtAmount - (covered?.amount ?? 0);
    return { time, base, discount, total, toPay, canEarly, early: early() && canEarly, covered, pointsBase, redeem };
  };

  return (
    <Show
      when={!(q.error() && !fresh())}
      fallback={
        <Sheet title={title()} onClose={props.onClose}>
          <ErrorState message={q.error()} />
        </Sheet>
      }
    >
      <Show
        when={q.data() && calc()}
        fallback={
          <Sheet title={title()} onClose={props.onClose}>
            <Skeleton lines={6} />
          </Sheet>
        }
      >
        {(() => {
          const p = () => q.data()!;
          const c = () => calc()!;
          const discountErr = () => {
            const pct = c().base > 0 ? (c().discount / c().base) * 100 : 0;
            const limit = user()?.discountLimitPct ?? 0;
            return c().discount > 0 && dReason().trim().length < 2 ? 'Укажите причину скидки' : c().discount > 0 && pct > limit + 1e-9 ? `Ваш лимит скидки — ${limit}%` : null;
          };
          const long = () => {
            const since = sessionForgotten(p(), Date.parse(p().serverNow));
            return longByServer() ? { ...since, forgotten: true, elapsedMin: Math.max(since.elapsedMin, FORGOTTEN_AFTER_MIN) } : since;
          };
          const payErr = () => (c().toPay > 0 ? choiceError(choice(), c().toPay, can('debts.manage')) : null);
          const refund = () => (c().toPay < 0 ? -c().toPay : 0);
          const debt = () => (c().toPay > 0 ? debtPart(choice(), c().toPay) : 0);
          const primaryText = () =>
            c().toPay <= 0 ? (refund() > 0 ? `Завершить · вернуть ${formatUZS(refund())}` : 'Завершить') : debt() === c().toPay ? `В долг ${formatUZS(debt())}` : `Принять ${formatUZS(c().toPay)}`;

          async function submit() {
            const pv = p();
            const cc = c();
            if (!fresh()) return;
            if (long().forgotten && !longOk()) return;
            if (!form.valid()) return;
            const { settlement, payRest } = cc.toPay > 0 ? buildSettlement(choice(), cc.toPay) : { settlement: { payments: [] }, payRest: undefined };
            const dm = dMode();
            const body = {
              settlement,
              payRest,
              billAt: pv.serverNow,
              amountFinal: override() ?? undefined,
              discount:
                cc.discount > 0
                  ? { ...(dm === 'custom' && dPercent() === 0 ? { amount: cc.discount } : { percent: dm === 'p10' ? 10 : dm === 'p20' ? 20 : dm === 'free' ? 100 : dPercent() }), reason: dReason().trim() }
                  : undefined,
              refundMethod: refundMethod(),
              note: note().trim(),
              emergencyReason: emergency() ? emergencyReason().trim() : undefined,
              early: cc.early || undefined,
              longConfirmed: long().forgotten || undefined,
              membershipId: membership()?.id,
              loyalty: loyaltyBody(loyalty().customerId ? { customerId: loyalty().customerId!, redeem: cc.redeem } : null),
            };
            const r = await run(() => api<{ totalAmount: number }>(`/api/sessions/${props.sessionId}/close`, { method: 'POST', body }), {
              success: `${props.stationName}: сессия закрыта`,
              onError: (e) => {
                if (e instanceof ApiError && e.code === 'LONG_SESSION') {
                  setLongByServer(true);
                  return true;
                }
                return form.handle(e);
              },
            });
            if (r) props.onDone();
          }

          return (
            <Sheet
              title={title()}
              onClose={props.onClose}
              locked={pending()}
              footer={
                <SheetActions
                  onCancel={props.onClose}
                  primaryText={primaryText()}
                  tone={debt() > 0 && debt() === c().toPay ? 'warning' : 'success'}
                  onPrimary={submit}
                  loading={pending()}
                  disabled={!fresh() || !!discountErr() || !!payErr() || (long().forgotten && !longOk())}
                />
              }
            >
              <Show when={emergency()}>
                <Field label="Причина остановки *" hint="Попадёт в аудит и в заметку сессии. Время до остановки оплачивается как обычно." error={form.of('emergencyReason')}>
                  <Input type="text" value={emergencyReason()} maxLength={300} placeholder="Драка, поломка, закрытие клуба…" onInput={(e) => setEmergencyReason(e.currentTarget.value)} />
                </Field>
              </Show>
              {/* Сессию, похоже, забыли закрыть: без подтверждения такая сумма уходит в кассу целиком (так было 13.11 — 46 ч) */}
              <Show when={long().forgotten}>
                <div role="alert" class="flex flex-col gap-2.5 rounded-[10px] border border-money-debt/40 bg-money-debt/10 px-3 py-2.5 text-[14px] leading-snug text-money-debt">
                  <div>
                    Сессия идёт {formatDuration(long().elapsedMin)} — не забыли ли её закрыть вовремя? Проверьте сумму перед оплатой.
                    {isManager() ? ' Если гость ушёл раньше, исправьте сумму ниже: «Изменить сумму за время».' : ' Если гость ушёл раньше, позовите администратора — он исправит сумму.'}
                  </div>
                  <label class="flex items-center justify-between gap-3 font-semibold text-foreground">
                    Сумму проверил, гость был здесь всё это время
                    <Switch checked={longOk()} onCheckedChange={setLongOk} aria-label="Сумму проверил, гость был здесь всё это время" />
                  </label>
                </div>
              </Show>
              <div class={lineStack}>
                <div {...lineRow()}>
                  <span class={lineLabel}>
                    Время · {formatDuration(p().minutes)}
                    <Show when={p().plannedMinutes}>
                      <small>
                        {p().packageName ?? `куплено ${formatDuration(p().plannedMinutes!)}`}
                        {p().minutes > p().plannedMinutes! ? ' + перерасход' : c().early ? ' · досрочно, по факту' : ''}
                      </small>
                    </Show>
                  </span>
                  <span class={lineValue}>{formatUZS(c().time)}</span>
                </div>
                <For each={p().barSales}>
                  {(s) => (
                    <div {...lineRow('sub')}>
                      <span class={lineLabel}>{s.items.map((i) => itemQtyLabel(i.name, i.qty, i.qtyUnit)).join(', ')}</span>
                      <span class={lineValue}>{formatUZS(s.total)}</span>
                    </div>
                  )}
                </For>
                <Show when={hasModule('bar') || p().barAmount !== 0}>
                  <div {...lineRow()}>
                    <span class={lineLabel}>Снеки</span>
                    <span class={lineValue}>{formatUZS(p().barAmount)}</span>
                  </div>
                </Show>
                <Show when={c().discount > 0}>
                  <div {...lineRow()}>
                    <span class={lineLabel}>
                      <Icon name="tag" size={16} /> Скидка
                    </span>
                    <span class={cn(lineValue, 'text-money-out print:text-black')}>−{formatUZS(c().discount)}</span>
                  </div>
                </Show>
                <Show when={p().paidAmount !== 0}>
                  <div {...lineRow()}>
                    <span class={lineLabel}>Предоплата</span>
                    <span class={cn(lineValue, 'text-money-in print:text-black')}>−{formatUZS(p().paidAmount)}</span>
                  </div>
                </Show>
                <Show when={p().debtAmount > 0}>
                  <div {...lineRow()}>
                    <span class={lineLabel}>Уже в долг</span>
                    <span class={cn(lineValue, 'text-money-debt print:text-black')}>−{formatUZS(p().debtAmount)}</span>
                  </div>
                </Show>
                <Show when={c().redeem > 0}>
                  <div {...lineRow()}>
                    <span class={lineLabel}>Баллы клиента</span>
                    <span class={cn(lineValue, 'text-money-in print:text-black')}>−{formatUZS(c().redeem)}</span>
                  </div>
                </Show>
                <Show when={membership() && c().covered}>
                  <div {...lineRow()}>
                    <span class={lineLabel}>
                      Абонемент · {hoursText(c().covered!.minutes)}
                      <small>{membership()!.name}</small>
                    </span>
                    <span class={cn(lineValue, 'text-money-in print:text-black')}>−{formatUZS(c().covered!.amount)}</span>
                  </div>
                </Show>
              </div>
              <Show when={c().canEarly && override() === null}>
                <Card class="flex items-start justify-between gap-3 px-3 py-2.5">
                  <label for="early-finish" class="min-w-0">
                    <b class="block">Досрочно — по факту</b>
                    <span class="text-[13px] text-muted-foreground">
                      Сыграно {formatDuration(p().minutes)} из {formatDuration(p().plannedMinutes ?? 0)}: по тарифу {formatUZS(p().earlyAmount ?? 0)} вместо {formatUZS(p().amount)}.
                      {p().paidAmount > 0 ? ' Лишняя предоплата вернётся клиенту.' : ''}
                    </span>
                  </label>
                  <Switch id="early-finish" checked={early()} onCheckedChange={setEarly} aria-label="Досрочно — по факту" />
                </Card>
              </Show>
              <Show when={(can('session.close') || emergency()) && c().time > 0}>
                <MembershipPay customerId={p().customerId} value={membership()} onChange={setMembership} covered={c().covered} />
              </Show>
              <Show when={!emergency()}>
                <LoyaltyBlock customerId={p().customerId} base={c().pointsBase} paidMoney={Math.max(0, c().toPay) + p().paidAmount} value={loyalty()} onChange={setLoyalty} />
              </Show>
              <TotalDue label={refund() > 0 ? 'Вернуть клиенту' : 'Итого к оплате'} value={formatUZS(refund() > 0 ? refund() : Math.max(0, c().toPay))} />

              <Show when={can('discount.apply')}>
                <Card class="flex flex-col gap-2.5 px-3 py-2.5">
                  <Field label="Скидка" error={form.of('discount', 'discountReason')}>
                    <Chips
                      options={[
                        { value: 'none', label: 'Нет' },
                        { value: 'p10', label: '−10%' },
                        { value: 'p20', label: '−20%' },
                        { value: 'free', label: 'Бесплатно' },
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
                    <Field label="Причина *" error={discountErr() ?? undefined} hint={`Ваш лимит скидки — ${user()?.discountLimitPct ?? 0}%`}>
                      <Input type="text" value={dReason()} maxLength={200} placeholder="Постоянный клиент, компенсация…" onInput={(e) => setDReason(e.currentTarget.value)} />
                    </Field>
                  </Show>
                </Card>
              </Show>

              <Show
                when={c().toPay > 0}
                fallback={
                  <Show when={refund() > 0}>
                    <Field label="Вернуть">
                      <Segmented
                        block
                        value={refundMethod()}
                        onChange={setRefundMethod}
                        options={[
                          { value: 'cash', label: 'Наличными' },
                          { value: 'card', label: 'На карту' },
                        ]}
                      />
                    </Field>
                  </Show>
                }
              >
                <PaymentPicker total={c().toPay} value={choice()} onChange={setChoice} canDebt={can('debts.manage')} overrideError={form.of('overrideReason')} />
              </Show>
              <Show when={payErr()}>
                <div class={fieldMsg}>{payErr()}</div>
              </Show>
              <Show when={form.of('payments', 'debt', 'customerName', 'phone')}>
                <div class={fieldMsg}>{form.of('payments', 'debt', 'customerName', 'phone')}</div>
              </Show>

              <Show when={isManager()}>
                <div>
                  <Show
                    when={showOverride()}
                    fallback={
                      <Button tone="ghost" size="sm" icon="edit" onClick={() => setShowOverride(true)}>
                        Изменить сумму за время
                      </Button>
                    }
                  >
                    <Field label="Сумма за время (вместо счётчика)" hint={`По счётчику: ${formatUZS(p().amount)}. Изменение попадёт в аудит.`} error={form.of('amountFinal')}>
                      <MoneyInput value={override()} onChange={setOverride} placeholder={String(p().amount)} />
                    </Field>
                  </Show>
                </div>
              </Show>

              <Field label="Заметка">
                <Input type="text" value={note()} maxLength={500} placeholder="Необязательно" onInput={(e) => setNote(e.currentTarget.value)} />
              </Field>
            </Sheet>
          );
        })()}
      </Show>
    </Show>
  );
}
