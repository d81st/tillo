import { useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../../../../shared/api';
import { useAuth } from '../../../../shared/auth';
import { formatDuration, formatUZS, itemQtyLabel } from '../../../../shared/format';
import { FORGOTTEN_AFTER_MIN, liveSession, sessionForgotten } from '../stations.billing';
import { serverNow } from '../../../../shared/hooks';
import { Icon } from '../../../../shared/icons';
import { Button, Chips, ErrorState, Field, MoneyInput, NumberStepper, Segmented, Sheet, SheetActions, Skeleton, TotalDue, fieldMsg, formRow, lineLabel, lineRow, lineStack, lineValue, useAction, useFormError } from '../../../../shared/ui';
import type { ActiveSession, BarSale } from '../stations.types';
import { PaymentPicker, buildSettlement, choiceError, debtPart, initialChoice, type PaymentChoice } from '../../../../core/payments';
import { MembershipPay, coverage, hoursText, type Membership } from '../../memberships';
import { LoyaltyBlock, loyaltyBody, type LoyaltyChoice } from '../../../../core/loyalty';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';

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
 * Диалог оплаты при завершении: сумма, скидка с обязательной причиной,
 * наличные / карта / долг / смешанно и «Итого к оплате». Сессия не закрывается молча.
 */
export default function PaymentSheet({
  sessionId,
  stationName,
  seed,
  onClose,
  onDone,
}: {
  sessionId: number;
  stationName: string;
  /** Сессия, которая уже есть на экране (карточка / окно сессии) */
  seed?: (ActiveSession & { barSales?: BarSale[] }) | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const { user, can, hasModule } = useAuth();
  const { run, pending } = useAction();
  const [p, setP] = useState<Preview | null>(() => (seed ? seedPreview(seed) : null));
  // Принять оплату можно только по счёту сервера: черновик из карточки лишь показывает цифры без ожидания
  const [fresh, setFresh] = useState(false);
  const defaultsApplied = useRef(false);
  const [loadErr, setLoadErr] = useState('');
  const [choice, setChoice] = useState<PaymentChoice>(initialChoice());
  const [dMode, setDMode] = useState<DiscountMode>('none');
  const [dPercent, setDPercent] = useState(0);
  const [dAmount, setDAmount] = useState<number | null>(null);
  const [dReason, setDReason] = useState('');
  const [override, setOverride] = useState<number | null>(null);
  const [showOverride, setShowOverride] = useState(false);
  const [refundMethod, setRefundMethod] = useState<'cash' | 'card'>('cash');
  const [note, setNote] = useState('');
  const [emergencyReason, setEmergencyReason] = useState('');
  // Клиент уходит раньше купленного времени: время по факту, разница — ему
  const [early, setEarly] = useState(false);
  // Время оплачивается часами абонемента клиента (бар — деньгами)
  const [membership, setMembership] = useState<Membership | null>(null);
  // Баллы клиента: списание — как скидка «Баллы» на то, что ещё не оплачено (до абонемента — как на сервере)
  const [loyalty, setLoyalty] = useState<LoyaltyChoice>({ customerId: null, redeem: 0 });
  /** Длинную сессию нельзя закрыть одним нажатием: 13.11 так ушло 1 399 500 сум за 46 часов */
  const [longOk, setLongOk] = useState(false);
  /** Окно открыли до 6 часов, а оплату нажали после: сервер попросил подтверждение — показываем его */
  const [longByServer, setLongByServer] = useState(false);

  const isManager = user?.role === 'owner' || user?.role === 'admin';
  // Владелец закрывает сессию только как аварийную остановку — с обязательной причиной
  const emergency = user?.role === 'owner';
  const form = useFormError([['emergencyReason', emergency && emergencyReason.trim().length < 3 && 'Укажите причину остановки — минимум 3 символа']]);
  const title = `${emergency ? 'Аварийная остановка' : 'Оплата'} — ${stationName}`;

  // Клиент и его скидка по умолчанию подставляются один раз — из черновика или из ответа сервера
  const applyDefaults = (d: Preview) => {
    if (defaultsApplied.current) return;
    defaultsApplied.current = true;
    if (d.customerId) {
      setChoice((c) => ({ ...c, customer: { customerId: d.customerId!, customerName: d.customerName ?? '', phone: '' } }));
    } else if (d.customerName) {
      setChoice((c) => ({ ...c, customer: { customerName: d.customerName ?? '', phone: '' } }));
    }
    if (d.customerDiscountPct > 0 && can('discount.apply')) {
      setDMode('custom');
      setDPercent(d.customerDiscountPct);
      setDReason('Скидка клиента');
    }
  };

  useEffect(() => {
    if (p) applyDefaults(p);
    api<Preview>(`/api/sessions/${sessionId}/preview`)
      .then((d) => {
        setP(d);
        setFresh(true);
        applyDefaults(d);
      })
      .catch((e) => setLoadErr(e instanceof Error ? e.message : 'Ошибка'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  const calc = useMemo(() => {
    if (!p) return null;
    const canEarly = p.earlyAmount !== null && p.earlyAmount < p.amount;
    const time = override ?? (early && canEarly ? p.earlyAmount! : p.amount);
    const base = time + p.barAmount;
    let discount = 0;
    if (dMode === 'p10') discount = discountFromPercent(base, 10);
    else if (dMode === 'p20') discount = discountFromPercent(base, 20);
    else if (dMode === 'free') discount = base;
    else if (dMode === 'custom') discount = dPercent > 0 ? discountFromPercent(base, dPercent) : Math.min(base, dAmount ?? 0);
    const afterDiscount = Math.max(0, base - discount);
    const pointsBase = Math.max(0, afterDiscount - p.paidAmount - p.debtAmount);
    const redeem = Math.min(loyalty.redeem, pointsBase);
    const total = afterDiscount - redeem;
    // Абонемент покрывает долю времени за списанные минуты — не больше, чем осталось оплатить (как на сервере)
    const covered = membership ? coverage({ minutesPlayed: p.minutes, minutesLeft: membership.minutesLeft, timeAmount: time, maxAmount: Math.max(0, total - p.paidAmount - p.debtAmount) }) : null;
    const toPay = total - p.paidAmount - p.debtAmount - (covered?.amount ?? 0);
    return { time, base, discount, total, toPay, canEarly, early: early && canEarly, covered, pointsBase, redeem };
  }, [p, override, early, dMode, dPercent, dAmount, membership, loyalty.redeem]);

  if (loadErr) {
    return (
      <Sheet title={title} onClose={onClose}>
        <ErrorState message={loadErr} />
      </Sheet>
    );
  }
  if (!p || !calc) {
    return (
      <Sheet title={title} onClose={onClose}>
        <Skeleton lines={6} />
      </Sheet>
    );
  }

  const discountPct = calc.base > 0 ? (calc.discount / calc.base) * 100 : 0;
  const discountErr =
    calc.discount > 0 && dReason.trim().length < 2
      ? 'Укажите причину скидки'
      : calc.discount > 0 && discountPct > (user?.discountLimitPct ?? 0) + 1e-9
        ? `Ваш лимит скидки — ${user?.discountLimitPct ?? 0}%`
        : null;
  const sinceOpen = sessionForgotten(p, Date.parse(p.serverNow));
  const long = longByServer ? { ...sinceOpen, forgotten: true, elapsedMin: Math.max(sinceOpen.elapsedMin, FORGOTTEN_AFTER_MIN) } : sinceOpen;
  const payErr = calc.toPay > 0 ? choiceError(choice, calc.toPay, can('debts.manage')) : null;
  const refund = calc.toPay < 0 ? -calc.toPay : 0;

  async function submit() {
    if (!p || !calc || !fresh) return;
    if (long.forgotten && !longOk) return;
    if (!form.valid()) return;
    const { settlement, payRest } = calc.toPay > 0 ? buildSettlement(choice, calc.toPay) : { settlement: { payments: [] }, payRest: undefined };
    const body = {
      settlement,
      payRest,
      billAt: p.serverNow,
      amountFinal: override ?? undefined,
      discount:
        calc.discount > 0
          ? { ...(dMode === 'custom' && dPercent === 0 ? { amount: calc.discount } : { percent: dMode === 'p10' ? 10 : dMode === 'p20' ? 20 : dMode === 'free' ? 100 : dPercent }), reason: dReason.trim() }
          : undefined,
      refundMethod,
      note: note.trim(),
      emergencyReason: emergency ? emergencyReason.trim() : undefined,
      early: calc.early || undefined,
      longConfirmed: long.forgotten || undefined,
      membershipId: membership?.id,
      loyalty: loyaltyBody(loyalty.customerId ? { customerId: loyalty.customerId, redeem: calc.redeem } : null),
    };
    const r = await run(() => api<{ totalAmount: number }>(`/api/sessions/${sessionId}/close`, { method: 'POST', body }), {
      success: `${stationName}: сессия закрыта`,
      onError: (e) => {
        if (e instanceof ApiError && e.code === 'LONG_SESSION') {
          setLongByServer(true);
          return true;
        }
        return form.handle(e);
      },
    });
    if (r) onDone();
  }

  const debt = calc.toPay > 0 ? debtPart(choice, calc.toPay) : 0;
  const primaryText =
    calc.toPay <= 0 ? (refund > 0 ? `Завершить · вернуть ${formatUZS(refund)}` : 'Завершить') : debt === calc.toPay ? `В долг ${formatUZS(debt)}` : `Принять ${formatUZS(calc.toPay)}`;

  return (
    <Sheet
      title={title}
      onClose={onClose}
      locked={pending}
      footer={
        <SheetActions onCancel={onClose} primaryText={primaryText} tone={debt > 0 && debt === calc.toPay ? 'warning' : 'success'} onPrimary={submit} loading={pending} disabled={!fresh || !!discountErr || !!payErr || (long.forgotten && !longOk)} />
      }
    >
      {emergency && (
        <Field label="Причина остановки *" hint="Попадёт в аудит и в заметку сессии. Время до остановки оплачивается как обычно." error={form.of('emergencyReason')}>
          <Input type="text" value={emergencyReason} maxLength={300} placeholder="Драка, поломка, закрытие клуба…" onChange={(e) => setEmergencyReason(e.target.value)} />
        </Field>
      )}
      {/* Сессию, похоже, забыли закрыть: без подтверждения такая сумма уходит в кассу целиком (так было 13.11 — 46 ч) */}
      {long.forgotten && (
        <div role="alert" className="flex flex-col gap-2.5 rounded-[10px] border border-money-debt/40 bg-money-debt/10 px-3 py-2.5 text-[14px] leading-snug text-money-debt">
          <div>
            Сессия идёт {formatDuration(long.elapsedMin)} — не забыли ли её закрыть вовремя? Проверьте сумму перед оплатой.
            {isManager ? ' Если гость ушёл раньше, исправьте сумму ниже: «Изменить сумму за время».' : ' Если гость ушёл раньше, позовите администратора — он исправит сумму.'}
          </div>
          <label className="flex items-center justify-between gap-3 font-semibold text-foreground">
            Сумму проверил, гость был здесь всё это время
            <Switch checked={longOk} onCheckedChange={setLongOk} aria-label="Сумму проверил, гость был здесь всё это время" />
          </label>
        </div>
      )}
      <div className={lineStack}>
        <div {...lineRow()}>
          <span className={lineLabel}>
            Время · {formatDuration(p.minutes)}
            {p.plannedMinutes ? (
              <small>
                {p.packageName ?? `куплено ${formatDuration(p.plannedMinutes)}`}
                {p.minutes > p.plannedMinutes ? ' + перерасход' : calc.early ? ' · досрочно, по факту' : ''}
              </small>
            ) : null}
          </span>
          <span className={lineValue}>{formatUZS(calc.time)}</span>
        </div>
        {p.barSales.map((s) => (
          <div {...lineRow('sub')} key={s.id}>
            <span className={lineLabel}>{s.items.map((i) => itemQtyLabel(i.name, i.qty, i.qtyUnit)).join(', ')}</span>
            <span className={lineValue}>{formatUZS(s.total)}</span>
          </div>
        ))}
        {(hasModule('bar') || p.barAmount !== 0) && (
          <div {...lineRow()}>
            <span className={lineLabel}>Снеки</span>
            <span className={lineValue}>{formatUZS(p.barAmount)}</span>
          </div>
        )}
        {calc.discount > 0 && (
          <div {...lineRow()}>
            <span className={lineLabel}>
              <Icon name="tag" size={16} /> Скидка
            </span>
            <span className={cn(lineValue, 'text-money-out print:text-black')}>−{formatUZS(calc.discount)}</span>
          </div>
        )}
        {p.paidAmount !== 0 && (
          <div {...lineRow()}>
            <span className={lineLabel}>Предоплата</span>
            <span className={cn(lineValue, 'text-money-in print:text-black')}>−{formatUZS(p.paidAmount)}</span>
          </div>
        )}
        {p.debtAmount > 0 && (
          <div {...lineRow()}>
            <span className={lineLabel}>Уже в долг</span>
            <span className={cn(lineValue, 'text-money-debt print:text-black')}>−{formatUZS(p.debtAmount)}</span>
          </div>
        )}
        {calc.redeem > 0 && (
          <div {...lineRow()}>
            <span className={lineLabel}>Баллы клиента</span>
            <span className={cn(lineValue, 'text-money-in print:text-black')}>−{formatUZS(calc.redeem)}</span>
          </div>
        )}
        {membership && calc.covered && (
          <div {...lineRow()}>
            <span className={lineLabel}>
              Абонемент · {hoursText(calc.covered.minutes)}
              <small>{membership.name}</small>
            </span>
            <span className={cn(lineValue, 'text-money-in print:text-black')}>−{formatUZS(calc.covered.amount)}</span>
          </div>
        )}
      </div>
      {calc.canEarly && override === null && (
        <Card className="flex items-start justify-between gap-3 px-3 py-2.5">
          <label htmlFor="early-finish" className="min-w-0">
            <b className="block">Досрочно — по факту</b>
            <span className="text-[13px] text-muted-foreground">
              Сыграно {formatDuration(p.minutes)} из {formatDuration(p.plannedMinutes ?? 0)}: по тарифу {formatUZS(p.earlyAmount ?? 0)} вместо {formatUZS(p.amount)}.
              {p.paidAmount > 0 ? ' Лишняя предоплата вернётся клиенту.' : ''}
            </span>
          </label>
          <Switch id="early-finish" checked={early} onCheckedChange={setEarly} aria-label="Досрочно — по факту" />
        </Card>
      )}
      {(can('session.close') || emergency) && calc.time > 0 && (
        <MembershipPay customerId={p.customerId} value={membership} onChange={setMembership} covered={calc.covered} />
      )}
      {!emergency && <LoyaltyBlock customerId={p.customerId} base={calc.pointsBase} paidMoney={Math.max(0, calc.toPay) + p.paidAmount} value={loyalty} onChange={setLoyalty} />}
      <TotalDue label={refund > 0 ? 'Вернуть клиенту' : 'Итого к оплате'} value={formatUZS(refund > 0 ? refund : Math.max(0, calc.toPay))} />

      {can('discount.apply') && (
        <Card className="flex flex-col gap-2.5 px-3 py-2.5">
          <Field label="Скидка" error={form.of('discount', 'discountReason')}>
            <Chips
              options={[
                { value: 'none', label: 'Нет' },
                { value: 'p10', label: '−10%' },
                { value: 'p20', label: '−20%' },
                { value: 'free', label: 'Бесплатно' },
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
            <Field label="Причина *" error={discountErr ?? undefined} hint={`Ваш лимит скидки — ${user?.discountLimitPct ?? 0}%`}>
              <Input type="text" value={dReason} maxLength={200} placeholder="Постоянный клиент, компенсация…" onChange={(e) => setDReason(e.target.value)} />
            </Field>
          )}
        </Card>
      )}

      {calc.toPay > 0 ? (
        <PaymentPicker total={calc.toPay} value={choice} onChange={setChoice} canDebt={can('debts.manage')} overrideError={form.of('overrideReason')} />
      ) : refund > 0 ? (
        <Field label="Вернуть">
          <Segmented block value={refundMethod} onChange={setRefundMethod} options={[{ value: 'cash', label: 'Наличными' }, { value: 'card', label: 'На карту' }]} />
        </Field>
      ) : null}
      {payErr && <div className={fieldMsg}>{payErr}</div>}
      {form.of('payments', 'debt', 'customerName', 'phone') && <div className={fieldMsg}>{form.of('payments', 'debt', 'customerName', 'phone')}</div>}

      {isManager && (
        <div>
          {!showOverride ? (
            <Button tone="ghost" size="sm" icon="edit" onClick={() => setShowOverride(true)}>
              Изменить сумму за время
            </Button>
          ) : (
            <Field label="Сумма за время (вместо счётчика)" hint={`По счётчику: ${formatUZS(p.amount)}. Изменение попадёт в аудит.`} error={form.of('amountFinal')}>
              <MoneyInput value={override} onChange={setOverride} placeholder={String(p.amount)} />
            </Field>
          )}
        </div>
      )}

      <Field label="Заметка">
        <Input type="text" value={note} maxLength={500} placeholder="Необязательно" onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Sheet>
  );
}
