import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../../shared/auth';
import { useDebounced } from '../../../../shared/hooks';
import { formatDuration, formatTime, formatUZS } from '../../../../shared/format';
import { Icon } from '../../../../shared/icons';
import { useSummary } from '../../../../shared/summary';
import { Button, Chips, DurationStepper, Field, FormStep, MoneyInput, MoreFields, Segmented, Sheet, SheetActions, Switch, fieldMsg, itemSub, itemTitle, qtyBox, useAction, useFormError } from '../../../../shared/ui';
import { RadioCard, RadioGroup } from '@/components/ui/radio-group';
import { intRange, money } from '../../../../shared/validate';
import type { Booking, SessionMode } from '../../../../shared/types';
import type { BusinessSettings, Package } from '../../../../core/settings';
import type { Station } from '../stations.types';
import { CustomerPicker, emptyCustomer, type CustomerValue } from '../../../../core/customers';
import { PaymentPicker, buildFixedSettlement, choiceError, initialChoice, type PaymentChoice } from '../../../../core/payments';
import { cn } from '@/lib/utils';
import { Alert } from '@/components/ui/alert';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { settingsApi } from '../../../../core/settings';
import * as stationsApi from '../stations.api';

interface Quote {
  hourlyRate: number;
  ratePlanName: string | null;
  plannedMinutes: number | null;
  fixedAmount: number | null;
  packageName: string | null;
  endsAt: string | null;
}

const TIME_CHIPS = [30, 60, 120, 180];
const AMOUNT_CHIPS = [10000, 15000, 20000, 30000, 50000];
const LATE_CHIPS = [5, 10, 15, 20, 30];
const LATE_REASONS = ['Забыл включить', 'Много клиентов — не успел', 'Не было света или интернета'];

/** Перед бронью на стол можно посадить только «по времени»: за столько минут до неё — без лимита нельзя (как на сервере) */
const BOOKING_HOLD_MIN = 120;

export default function StartSessionSheet({
  station,
  booking,
  onClose,
  onDone,
}: {
  station: Station;
  /** Старт по брони: клиент пришёл */
  booking?: Booking;
  onClose: () => void;
  onDone: () => void;
}) {
  const { can, hasModule } = useAuth();
  const { summary } = useSummary();
  const navigate = useNavigate();
  const { run, pending } = useAction();

  // Бронь, по которой пришёл клиент (передана сразу или выбрана кнопкой «Клиент пришёл»)
  const [byBooking, setByBooking] = useState<Booking | null>(booking ?? null);
  // Ближайшая чужая бронь этой точки: стол надо освободить к её началу
  const nextBooking = (summary?.bookings?.upcoming ?? [])
    .filter((b) => b.stationId === station.id && b.id !== byBooking?.id)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
  const minutesToBooking = nextBooking ? Math.floor((new Date(nextBooking.startsAt).getTime() - Date.now()) / 60000) : null;
  const bookedNow = minutesToBooking !== null && minutesToBooking <= 0;
  const bookingSoon = minutesToBooking !== null && minutesToBooking > 0 && minutesToBooking <= BOOKING_HOLD_MIN;
  /** Сколько можно поставить «по времени»: перед бронью — не дольше, чем до её начала */
  const timeMax = bookingSoon ? Math.max(5, minutesToBooking!) : 1440;
  const timeChips = TIME_CHIPS.filter((m) => m <= timeMax);

  const [mode, setMode] = useState<SessionMode>(booking ? (booking.unlimited ? 'unlimited' : 'time') : bookingSoon ? 'time' : 'unlimited');
  const [minutes, setMinutes] = useState<number | null>(
    booking ? booking.minutes : bookingSoon && minutesToBooking !== null ? Math.min(60, minutesToBooking) : 60,
  );
  const [amount, setAmount] = useState<number | null>(15000);
  const [packageId, setPackageId] = useState<number | null>(null);
  const [players, setPlayers] = useState(2);
  const [rateKind, setRateKind] = useState<'standard' | 'group'>('standard');
  const [customer, setCustomer] = useState<CustomerValue>(
    booking ? { customerId: booking.customerId ?? undefined, customerName: booking.customerName, phone: booking.customerPhone } : { ...emptyCustomer },
  );
  /** Клиент по брони пришёл — подставить его и время брони */
  const takeBooking = (b: Booking) => {
    setByBooking(b);
    setCustomer({ customerId: b.customerId ?? undefined, customerName: b.customerName, phone: b.customerPhone });
    setMode(b.unlimited ? 'unlimited' : 'time');
    setMinutes(b.minutes);
  };
  const [note, setNote] = useState('');
  /** Предоплата: нет / вся сумма лимита / часть (остаток — при закрытии) */
  const [prepay, setPrepay] = useState<'no' | 'full' | 'part'>('no');
  const [partAmount, setPartAmount] = useState<number | null>(null);
  const [partMethod, setPartMethod] = useState<'cash' | 'card'>('cash');
  const [payChoice, setPayChoice] = useState<PaymentChoice>(initialChoice());
  const [packages, setPackages] = useState<Package[]>([]);
  /** Старт с опозданием: клиенты уже играют N минут (не больше, чем разрешил клуб; 0 — выключено) */
  const [lateMax, setLateMax] = useState(0);
  const [lateOn, setLateOn] = useState(false);
  const [lateMin, setLateMin] = useState<number | null>(10);
  const [lateReason, setLateReason] = useState('');
  const late = lateOn ? lateMin ?? 0 : 0;
  useEffect(() => {
    settingsApi.getBusiness<BusinessSettings>()
      .then((s) => setLateMax(s.lateStartMaxMin ?? 0))
      .catch(() => setLateMax(0));
  }, []);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteErr, setQuoteErr] = useState('');

  const form = useFormError([
    ['minutes', mode === 'time' && intRange(minutes, 5, 1440, 'Время — от 5 минут до 24 часов')],
    ['minutes', bookedNow && `Стол забронирован с ${formatTime(nextBooking!.startsAt)} — ${nextBooking!.customerName}`],
    ['minutes', bookingSoon && mode === 'unlimited' && `В ${formatTime(nextBooking!.startsAt)} здесь бронь — выберите «По времени»`],
    ['minutes', bookingSoon && mode === 'time' && (minutes ?? 0) > minutesToBooking! && `До брони в ${formatTime(nextBooking!.startsAt)} — не больше ${minutesToBooking} мин`],
    ['amount', mode === 'amount' && money(amount, 'Укажите сумму')],
    ['packageId', mode === 'package' && !packageId && 'Выберите пакет'],
    ['lateMinutes', lateOn && (lateMin === null || lateMin < 1 || lateMin > lateMax) && `Опоздание — от 1 до ${lateMax} мин`],
    [
      'lateMinutes',
      lateOn && mode !== 'unlimited' && quote?.plannedMinutes != null && late >= quote.plannedMinutes &&
        `Клиенты уже наиграли всё купленное время — возьмите больше времени или «без лимита»`,
    ],
    ['lateReason', lateOn && lateReason.trim().length < 3 && 'Укажите причину — минимум 3 символа'],
    [
      'prepay',
      mode !== 'unlimited' &&
        prepay === 'part' &&
        (money(partAmount, 'Укажите, сколько клиент вносит сейчас') ||
          (quote?.fixedAmount && (partAmount ?? 0) >= quote.fixedAmount && 'Это вся сумма — выберите «Всю сумму»')),
    ],
  ]);

  // Без модуля смен время запускается без смены (как и на сервере)
  const shiftOpen = !hasModule('shifts') || !!summary?.shift;

  useEffect(() => {
    settingsApi.listActivePackages<Package[]>()
      .then((ps) => setPackages(ps.filter((p) => !p.zone || p.zone === station.zone)))
      .catch(() => setPackages([]));
  }, [station.zone]);

  const quoteKey = useDebounced(JSON.stringify({ mode, minutes, amount, packageId, rateKind, players, late }), 250);
  useEffect(() => {
    const body = {
      stationId: station.id,
      mode,
      minutes: mode === 'time' ? minutes ?? undefined : undefined,
      amount: mode === 'amount' ? amount ?? undefined : undefined,
      packageId: mode === 'package' ? packageId ?? undefined : undefined,
      rateKind: station.groupEnabled ? rateKind : undefined,
      playersCount: station.groupEnabled ? players : undefined,
      lateMinutes: late || undefined,
    };
    if ((mode === 'time' && !minutes) || (mode === 'amount' && !amount) || (mode === 'package' && !packageId)) {
      setQuote(null);
      return;
    }
    let alive = true;
    stationsApi.quoteSession<Quote>(body)
      .then((q) => {
        if (!alive) return;
        setQuote(q);
        setQuoteErr('');
      })
      .catch((e) => alive && setQuoteErr(e instanceof Error ? e.message : ''));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteKey]);

  const limited = mode !== 'unlimited';
  const fixed = quote?.fixedAmount ?? 0;
  const prepayErr = limited && prepay === 'full' ? choiceError(payChoice, fixed, can('debts.manage')) : null;

  const quoteLine = useMemo(() => {
    if (!quote) return null;
    if (mode === 'unlimited') return `Тариф ${formatUZS(quote.hourlyRate)}/час${quote.ratePlanName ? ` · ${quote.ratePlanName}` : ''}`;
    if (mode === 'amount') return `${formatUZS(quote.fixedAmount)} = ${formatDuration(quote.plannedMinutes ?? 0)}, до ${formatTime(quote.endsAt)}`;
    return `${formatDuration(quote.plannedMinutes ?? 0)} = ${formatUZS(quote.fixedAmount)}, до ${formatTime(quote.endsAt)}`;
  }, [quote, mode]);

  async function submit() {
    if (!form.valid()) return;
    const body = {
      stationId: station.id,
      mode,
      minutes: mode === 'time' ? minutes : undefined,
      amount: mode === 'amount' ? amount : undefined,
      packageId: mode === 'package' ? packageId : undefined,
      playersCount: station.groupEnabled ? players : undefined,
      rateKind: station.groupEnabled ? rateKind : undefined,
      customerId: customer.customerId,
      customerName: customer.customerId ? undefined : customer.customerName.trim() || undefined,
      customerPhone: customer.customerId ? undefined : customer.phone || undefined,
      note: note.trim(),
      prepay:
        limited && prepay === 'full'
          ? buildFixedSettlement(payChoice, fixed)
          : limited && prepay === 'part'
            ? { payments: [{ method: partMethod, amount: partAmount ?? 0 }] }
            : undefined,
      prepayPartial: limited && prepay === 'part' ? true : undefined,
      bookingId: byBooking?.id,
      lateMinutes: late || undefined,
      lateReason: late ? lateReason.trim() : undefined,
    };
    const r = await run(() => stationsApi.startSession(body), {
      success: `Старт: ${station.name}`,
      onError: form.handle,
    });
    if (r) onDone();
  }

  return (
    <Sheet
      title={`${byBooking ? 'По брони' : 'Старт'} — ${station.name}`}
      onClose={onClose}
      locked={pending}
      footer={
        <SheetActions
          onCancel={onClose}
          primaryText={shiftOpen ? 'Начать' : 'Смена не открыта'}
          primaryIcon="play"
          tone="success"
          onPrimary={submit}
          loading={pending}
          disabled={!shiftOpen || !!prepayErr || !!quoteErr || (limited && prepay !== 'no' && !quote)}
        />
      }
    >
      {!shiftOpen && (
        <Alert variant="warning">
          <Icon name="alert" size={20} />
          <span className="min-w-0 flex-1">Старт невозможен: смена не открыта.</span>
          {can('shift.open') && (
            <Button tone="warning" size="sm" onClick={() => navigate('/shift')}>
              Открыть смену
            </Button>
          )}
        </Alert>
      )}

      {byBooking && (
        <Alert variant="info">
          <Icon name="calendar" size={20} />
          <span className="min-w-0 flex-1">
            Бронь: <b>{byBooking.customerName}</b>, {byBooking.unlimited ? `с ${formatTime(byBooking.startsAt)}, без лимита — оплата по факту` : `${formatTime(byBooking.startsAt)}–${formatTime(byBooking.endsAt)}`}
          </span>
        </Alert>
      )}
      {bookedNow && nextBooking && (
        <div className="flex flex-col gap-2.5" style={{ gap: 8 }}>
          <Alert variant="danger">
            <Icon name="calendar" size={20} />
            <span className="min-w-0 flex-1">
              Стол забронирован с {formatTime(nextBooking.startsAt)}: <b>{nextBooking.customerName}</b>
              {nextBooking.late ? ' — опаздывает' : ''}. Клиента без брони посадите за другой стол.
            </span>
          </Alert>
          {can('bookings.manage') && (
            <Button tone="primary" icon="check" block onClick={() => takeBooking(nextBooking)}>
              Это {nextBooking.customerName} — клиент пришёл
            </Button>
          )}
        </div>
      )}
      {bookingSoon && nextBooking && (
        <Alert variant="warning">
          <Icon name="calendar" size={20} />
          <span className="min-w-0 flex-1">
            В {formatTime(nextBooking.startsAt)} бронь — {nextBooking.customerName}. Время — не больше {minutesToBooking} мин.
          </span>
        </Alert>
      )}

      <FormStep n={1} title="Время" aside={`${formatUZS(rateKind === 'group' ? station.groupRate : quote?.hourlyRate ?? station.hourlyRate)}/час`}>

      {station.groupEnabled && (
        <>
          <Field label="Сколько человек">
            <div className={qtyBox}>
              <button type="button" onClick={() => { const v = Math.max(1, players - 1); setPlayers(v); if (v < 3) setRateKind('standard'); }} aria-label="Меньше">
                <Icon name="minus" size={20} />
              </button>
              <b style={{ fontSize: 22 }}>{players}</b>
              <button type="button" onClick={() => { const v = Math.min(20, players + 1); setPlayers(v); if (v >= 3) setRateKind('group'); }} aria-label="Больше">
                <Icon name="plus" size={20} />
              </button>
            </div>
          </Field>
          <Field label="Тариф">
            <Segmented
              block
              value={rateKind}
              onChange={setRateKind}
              options={[
                { value: 'standard', label: `Стандарт · ${formatUZS(station.hourlyRate)}` },
                { value: 'group', label: `3+ чел · ${formatUZS(station.groupRate)}`, disabled: players < 3 },
              ]}
            />
          </Field>
        </>
      )}

      <Field label="Режим" error={form.of('minutes', 'amount', 'packageId')}>
        <Segmented
          block
          value={mode}
          onChange={setMode}
          options={[
            { value: 'unlimited', label: 'Без лимита' },
            { value: 'time', label: 'По времени' },
            { value: 'amount', label: 'По сумме' },
            ...(packages.length ? [{ value: 'package' as SessionMode, label: 'Пакет' }] : []),
          ]}
        />
      </Field>

      {mode === 'time' && (
        <>
          {timeChips.length > 0 && (
            <Chips options={timeChips.map((m) => ({ value: m, label: formatDuration(m) }))} value={timeChips.includes(minutes ?? 0) ? minutes : null} onChange={setMinutes} />
          )}
          {/* Точное время — кнопками, шаг 15 минут; перед бронью — не дольше, чем до её начала */}
          <Field label="Время" error={form.of('minutes')}>
            <DurationStepper
              value={minutes}
              onChange={setMinutes}
              min={Math.min(15, timeMax)}
              max={timeMax}
              step={15}
            />
          </Field>
        </>
      )}

      {mode === 'amount' && (
        <>
          <Chips options={AMOUNT_CHIPS.map((a) => ({ value: a, label: formatUZS(a) }))} value={amount} onChange={setAmount} />
          <Field label="Своя сумма" error={form.of('amount')}>
            <MoneyInput value={amount} onChange={setAmount} />
          </Field>
        </>
      )}

      {mode === 'package' && (
        <RadioGroup value={packageId === null ? '' : String(packageId)} onValueChange={(v) => setPackageId(Number(v))}>
          {packages.map((p) => (
            <RadioCard key={p.id} value={String(p.id)} disabled={!p.availableNow}>
              <span className="min-w-0 flex-1">
                <span className={itemTitle}>{p.name}</span>
                <span className={itemSub} style={{ display: 'block' }}>
                  {p.kind === 'until' ? `до ${p.untilTime}` : formatDuration(p.minutes ?? 0)}
                  {!p.availableNow && p.availableFrom ? ` · доступен ${p.availableFrom}–${p.availableTo}` : ''}
                </span>
              </span>
              <b className="tabular-nums">{formatUZS(p.price)}</b>
            </RadioCard>
          ))}
        </RadioGroup>
      )}

      {(quoteLine || quoteErr) && (
        <Alert variant={quoteErr ? 'danger' : 'info'}>
          <Icon name={quoteErr ? 'alert' : 'timer'} size={20} />
          <span>{quoteErr || quoteLine}</span>
        </Alert>
      )}
      </FormStep>

      <FormStep n={2} title="Клиент" aside="необязательно">
        <CustomerPicker value={customer} onChange={setCustomer} label="Кто играет" />
        <MoreFields
          label="Дополнительно"
          summary={lateMax > 0 ? 'комментарий, «клиенты уже играют»' : 'комментарий'}
          defaultOpen={lateOn || !!note}
        >
          <Field label="Комментарий">
            <Input type="text" value={note} maxLength={300} placeholder="Необязательно" onChange={(e) => setNote(e.target.value)} />
          </Field>

      {lateMax > 0 && (
        <Card className={cn('flex flex-col gap-2.5 px-3 py-2.5', lateOn && 'border-[color-mix(in_srgb,var(--debt)_45%,transparent)]')}>
          <Switch
            checked={lateOn}
            onChange={setLateOn}
            label="Клиенты уже играют"
            description="Не включили время вовремя — отсчёт начнётся раньше, эти минуты войдут в оплату"
          />
          {lateOn && (
            <>
              <Field label="Сколько уже играют *" error={form.of('lateMinutes')} hint={`Не больше ${lateMax} мин · отсчёт с ${formatTime(new Date(Date.now() - late * 60_000).toISOString())}`}>
                <Chips options={LATE_CHIPS.filter((m) => m <= lateMax).map((m) => ({ value: m, label: `${m} мин` }))} value={lateMin} onChange={setLateMin} />
                <div style={{ marginTop: 8 }}>
                  <DurationStepper value={lateMin} onChange={setLateMin} min={1} max={lateMax} step={5} />
                </div>
              </Field>
              <Field label="Почему с опозданием *" error={form.of('lateReason')} hint="Видно владельцу в истории и журнале">
                <Chips options={LATE_REASONS.map((r) => ({ value: r, label: r }))} value={lateReason} onChange={setLateReason} />
                <Input type="text" value={lateReason} maxLength={200} placeholder="Или своими словами" onChange={(e) => setLateReason(e.target.value)} style={{ marginTop: 8 }} />
              </Field>
            </>
          )}
        </Card>
      )}

        </MoreFields>
      </FormStep>

      {limited && quote?.fixedAmount ? (
        <FormStep n={3} title="Предоплата" aside={`время стоит ${formatUZS(quote.fixedAmount)}`}>
          <Segmented
            block
            value={prepay}
            onChange={setPrepay}
            options={[
              { value: 'no', label: 'Нет' },
              { value: 'full', label: 'Всю сумму' },
              { value: 'part', label: 'Часть' },
            ]}
          />
          {prepay === 'part' && (
            <div className="flex flex-col gap-2.5 mt-3">
              <Field
                label="Клиент вносит сейчас *"
                error={form.of('prepay')}
                hint={
                  partAmount && partAmount < quote.fixedAmount
                    ? `Остаток ${formatUZS(quote.fixedAmount - partAmount)} — доплатит при закрытии`
                    : 'Остаток клиент доплатит при закрытии'
                }
              >
                <MoneyInput value={partAmount} onChange={setPartAmount} />
              </Field>
              <Chips
                options={[0.5, 0.25]
                  .map((k) => Math.ceil((quote.fixedAmount! * k) / 1000) * 1000)
                  .filter((v, i, arr) => v > 0 && v < quote.fixedAmount! && arr.indexOf(v) === i)
                  .map((v) => ({ value: v, label: formatUZS(v) }))}
                value={partAmount}
                onChange={setPartAmount}
              />
              <Segmented
                block
                value={partMethod}
                onChange={setPartMethod}
                options={[
                  { value: 'cash', label: 'Наличные' },
                  { value: 'card', label: 'Карта' },
                ]}
              />
            </div>
          )}
          {prepay === 'full' && (
            <div className="mt-3">
              <PaymentPicker total={quote.fixedAmount} value={payChoice} onChange={setPayChoice} canDebt={can('debts.manage')} allowMixed={false} overrideError={form.of('overrideReason')} debtError={form.of('debt')} />
              {prepayErr && <div className={cn(fieldMsg, 'mt-3')}>{prepayErr}</div>}
            </div>
          )}
        </FormStep>
      ) : null}
    </Sheet>
  );
}
