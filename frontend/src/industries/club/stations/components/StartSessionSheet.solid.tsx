/** @jsxImportSource solid-js */
import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatDuration, formatTime, formatUZS } from '../../../../shared/format';
import { intRange, money } from '../../../../shared/validate';
import type { Booking, SessionMode } from '../../../../shared/types';
import type { BusinessSettings, Package } from '../../../../core/settings/settings.types';
import * as settingsApi from '../../../../core/settings/settings.api';
import { emptyCustomer, type CustomerValue } from '../../../../core/customers/customers.value';
import CustomerPicker from '../../../../core/customers/components/CustomerPicker.solid';
import PaymentPicker from '../../../../core/payments/components/PaymentPicker.solid';
import { buildFixedSettlement, choiceError, initialChoice, type PaymentChoice } from '../../../../core/payments/payments.choice';
import { useAuth } from '../../../../solid/shared/auth';
import { createDebounced } from '../../../../solid/shared/hooks';
import { useNavigate } from '../../../../solid/shared/router';
import { useSummary } from '../../../../solid/shared/summary';
import { Icon } from '../../../../solid/shared/icons.solid';
import { Alert, Card, Input } from '../../../../solid/components/ui/parts.solid';
import { RadioCard, RadioGroup } from '../../../../solid/components/ui/radio-group.solid';
import { Button, Chips, DurationStepper, Field, FormStep, MoneyInput, MoreFields, Segmented, Sheet, SheetActions, Switch, fieldMsg, itemSub, itemTitle, qtyBox, useAction, useFormError } from '../../../../solid/shared/ui';
import type { Station } from '../stations.types';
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

/**
 * Старт сессии на точке (как StartSessionSheet.tsx): режим (без лимита, по времени, по сумме, пакет), группа, клиент,
 * старт с опозданием, предоплата. Цена — с сервера (quote) по мере выбора. Старт по брони — клиент пришёл.
 */
export default function StartSessionSheet(props: {
  station: Station;
  /** Старт по брони: клиент пришёл */
  booking?: Booking;
  onClose: () => void;
  onDone: () => void;
}) {
  const station = props.station;
  const booking = props.booking;
  const { can, hasModule } = useAuth();
  const summary = useSummary();
  const navigate = useNavigate();
  const { run, pending } = useAction();

  // Бронь, по которой пришёл клиент (передана сразу или выбрана кнопкой «Клиент пришёл»)
  const [byBooking, setByBooking] = createSignal<Booking | null>(booking ?? null);
  // Ближайшая чужая бронь этой точки: стол надо освободить к её началу
  const nextBooking = () =>
    (summary()?.bookings?.upcoming ?? [])
      .filter((b) => b.stationId === station.id && b.id !== byBooking()?.id)
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
  const minutesToBooking = () => (nextBooking() ? Math.floor((new Date(nextBooking()!.startsAt).getTime() - Date.now()) / 60000) : null);
  const bookedNow = () => minutesToBooking() !== null && minutesToBooking()! <= 0;
  const bookingSoon = () => minutesToBooking() !== null && minutesToBooking()! > 0 && minutesToBooking()! <= BOOKING_HOLD_MIN;
  /** Сколько можно поставить «по времени»: перед бронью — не дольше, чем до её начала */
  const timeMax = () => (bookingSoon() ? Math.max(5, minutesToBooking()!) : 1440);
  const timeChips = () => TIME_CHIPS.filter((m) => m <= timeMax());

  const [mode, setMode] = createSignal<SessionMode>(booking ? (booking.unlimited ? 'unlimited' : 'time') : bookingSoon() ? 'time' : 'unlimited');
  const [minutes, setMinutes] = createSignal<number | null>(booking ? booking.minutes : bookingSoon() && minutesToBooking() !== null ? Math.min(60, minutesToBooking()!) : 60);
  const [amount, setAmount] = createSignal<number | null>(15000);
  const [packageId, setPackageId] = createSignal<number | null>(null);
  const [players, setPlayers] = createSignal(2);
  const [rateKind, setRateKind] = createSignal<'standard' | 'group'>('standard');
  const [customer, setCustomer] = createSignal<CustomerValue>(
    booking ? { customerId: booking.customerId ?? undefined, customerName: booking.customerName, phone: booking.customerPhone } : { ...emptyCustomer },
  );
  /** Клиент по брони пришёл — подставить его и время брони */
  const takeBooking = (b: Booking) => {
    setByBooking(b);
    setCustomer({ customerId: b.customerId ?? undefined, customerName: b.customerName, phone: b.customerPhone });
    setMode(b.unlimited ? 'unlimited' : 'time');
    setMinutes(b.minutes);
  };
  const [note, setNote] = createSignal('');
  /** Предоплата: нет / вся сумма лимита / часть (остаток — при закрытии) */
  const [prepay, setPrepay] = createSignal<'no' | 'full' | 'part'>('no');
  const [partAmount, setPartAmount] = createSignal<number | null>(null);
  const [partMethod, setPartMethod] = createSignal<'cash' | 'card'>('cash');
  const [payChoice, setPayChoice] = createSignal<PaymentChoice>(initialChoice());
  const [packages, setPackages] = createSignal<Package[]>([]);
  /** Старт с опозданием: клиенты уже играют N минут (не больше, чем разрешил клуб; 0 — выключено) */
  const [lateMax, setLateMax] = createSignal(0);
  const [lateOn, setLateOn] = createSignal(false);
  const [lateMin, setLateMin] = createSignal<number | null>(10);
  const [lateReason, setLateReason] = createSignal('');
  const late = () => (lateOn() ? (lateMin() ?? 0) : 0);
  const [quote, setQuote] = createSignal<Quote | null>(null);
  const [quoteErr, setQuoteErr] = createSignal('');

  onMount(() => {
    settingsApi
      .getBusiness<BusinessSettings>()
      .then((s) => setLateMax(s.lateStartMaxMin ?? 0))
      .catch(() => setLateMax(0));
    settingsApi
      .listActivePackages<Package[]>()
      .then((ps) => setPackages(ps.filter((p) => !p.zone || p.zone === station.zone)))
      .catch(() => setPackages([]));
  });

  const form = useFormError(() => {
    const nb = nextBooking();
    const q = quote();
    return [
      ['minutes', mode() === 'time' && intRange(minutes(), 5, 1440, 'Время — от 5 минут до 24 часов')],
      ['minutes', bookedNow() && `Стол забронирован с ${formatTime(nb!.startsAt)} — ${nb!.customerName}`],
      ['minutes', bookingSoon() && mode() === 'unlimited' && `В ${formatTime(nb!.startsAt)} здесь бронь — выберите «По времени»`],
      ['minutes', bookingSoon() && mode() === 'time' && (minutes() ?? 0) > minutesToBooking()! && `До брони в ${formatTime(nb!.startsAt)} — не больше ${minutesToBooking()} мин`],
      ['amount', mode() === 'amount' && money(amount(), 'Укажите сумму')],
      ['packageId', mode() === 'package' && !packageId() && 'Выберите пакет'],
      ['lateMinutes', lateOn() && (lateMin() === null || lateMin()! < 1 || lateMin()! > lateMax()) && `Опоздание — от 1 до ${lateMax()} мин`],
      [
        'lateMinutes',
        lateOn() && mode() !== 'unlimited' && q?.plannedMinutes != null && late() >= q.plannedMinutes && 'Клиенты уже наиграли всё купленное время — возьмите больше времени или «без лимита»',
      ],
      ['lateReason', lateOn() && lateReason().trim().length < 3 && 'Укажите причину — минимум 3 символа'],
      [
        'prepay',
        mode() !== 'unlimited' &&
          prepay() === 'part' &&
          (money(partAmount(), 'Укажите, сколько клиент вносит сейчас') || (!!q?.fixedAmount && (partAmount() ?? 0) >= q.fixedAmount && 'Это вся сумма — выберите «Всю сумму»')),
      ],
    ] as const;
  });

  // Без модуля смен время запускается без смены (как и на сервере)
  const shiftOpen = () => !hasModule('shifts') || !!summary()?.shift;

  // Цена с сервера — через 250 мс после последнего изменения; ответ на устаревший выбор отбрасывается
  const quoteKey = createDebounced(() => JSON.stringify({ mode: mode(), minutes: minutes(), amount: amount(), packageId: packageId(), rateKind: rateKind(), players: players(), late: late() }), 250);
  createEffect(
    on(quoteKey, () => {
      const m = mode();
      const body = {
        stationId: station.id,
        mode: m,
        minutes: m === 'time' ? (minutes() ?? undefined) : undefined,
        amount: m === 'amount' ? (amount() ?? undefined) : undefined,
        packageId: m === 'package' ? (packageId() ?? undefined) : undefined,
        rateKind: station.groupEnabled ? rateKind() : undefined,
        playersCount: station.groupEnabled ? players() : undefined,
        lateMinutes: late() || undefined,
      };
      if ((m === 'time' && !minutes()) || (m === 'amount' && !amount()) || (m === 'package' && !packageId())) {
        setQuote(null);
        return;
      }
      let alive = true;
      onCleanup(() => (alive = false));
      stationsApi
        .quoteSession<Quote>(body)
        .then((q) => {
          if (!alive) return;
          setQuote(q);
          setQuoteErr('');
        })
        .catch((e) => alive && setQuoteErr(e instanceof Error ? e.message : ''));
    }),
  );

  const limited = () => mode() !== 'unlimited';
  const fixed = () => quote()?.fixedAmount ?? 0;
  const prepayErr = () => (limited() && prepay() === 'full' ? choiceError(payChoice(), fixed(), can('debts.manage')) : null);

  const quoteLine = () => {
    const q = quote();
    if (!q) return null;
    if (mode() === 'unlimited') return `Тариф ${formatUZS(q.hourlyRate)}/час${q.ratePlanName ? ` · ${q.ratePlanName}` : ''}`;
    if (mode() === 'amount') return `${formatUZS(q.fixedAmount)} = ${formatDuration(q.plannedMinutes ?? 0)}, до ${formatTime(q.endsAt)}`;
    return `${formatDuration(q.plannedMinutes ?? 0)} = ${formatUZS(q.fixedAmount)}, до ${formatTime(q.endsAt)}`;
  };

  async function submit() {
    if (!form.valid()) return;
    const c = customer();
    const m = mode();
    const body = {
      stationId: station.id,
      mode: m,
      minutes: m === 'time' ? minutes() : undefined,
      amount: m === 'amount' ? amount() : undefined,
      packageId: m === 'package' ? packageId() : undefined,
      playersCount: station.groupEnabled ? players() : undefined,
      rateKind: station.groupEnabled ? rateKind() : undefined,
      customerId: c.customerId,
      customerName: c.customerId ? undefined : c.customerName.trim() || undefined,
      customerPhone: c.customerId ? undefined : c.phone || undefined,
      note: note().trim(),
      prepay:
        limited() && prepay() === 'full'
          ? buildFixedSettlement(payChoice(), fixed())
          : limited() && prepay() === 'part'
            ? { payments: [{ method: partMethod(), amount: partAmount() ?? 0 }] }
            : undefined,
      prepayPartial: limited() && prepay() === 'part' ? true : undefined,
      bookingId: byBooking()?.id,
      lateMinutes: late() || undefined,
      lateReason: late() ? lateReason().trim() : undefined,
    };
    const r = await run(() => stationsApi.startSession(body), { success: `Старт: ${station.name}`, onError: form.handle });
    if (r) props.onDone();
  }

  // Меньше трёх — только стандарт; стало трое и больше — групповой тариф (вручную можно вернуть стандарт)
  const fewer = () => {
    const v = Math.max(1, players() - 1);
    setPlayers(v);
    if (v < 3) setRateKind('standard');
  };
  const more = () => {
    const v = Math.min(20, players() + 1);
    setPlayers(v);
    if (v >= 3) setRateKind('group');
  };

  return (
    <Sheet
      title={`${byBooking() ? 'По брони' : 'Старт'} — ${station.name}`}
      onClose={props.onClose}
      locked={pending()}
      footer={
        <SheetActions
          onCancel={props.onClose}
          primaryText={shiftOpen() ? 'Начать' : 'Смена не открыта'}
          primaryIcon="play"
          tone="success"
          onPrimary={submit}
          loading={pending()}
          disabled={!shiftOpen() || !!prepayErr() || !!quoteErr() || (limited() && prepay() !== 'no' && !quote())}
        />
      }
    >
      <Show when={!shiftOpen()}>
        <Alert variant="warning">
          <Icon name="alert" size={20} />
          <span class="min-w-0 flex-1">Старт невозможен: смена не открыта.</span>
          <Show when={can('shift.open')}>
            <Button tone="warning" size="sm" onClick={() => navigate('/shift')}>
              Открыть смену
            </Button>
          </Show>
        </Alert>
      </Show>

      <Show when={byBooking()}>
        {(b) => (
          <Alert variant="info">
            <Icon name="calendar" size={20} />
            <span class="min-w-0 flex-1">
              Бронь: <b>{b().customerName}</b>, {b().unlimited ? `с ${formatTime(b().startsAt)}, без лимита — оплата по факту` : `${formatTime(b().startsAt)}–${formatTime(b().endsAt)}`}
            </span>
          </Alert>
        )}
      </Show>
      <Show when={bookedNow() && nextBooking()}>
        {(nb) => (
          <div class="flex flex-col gap-2.5" style={{ gap: '8px' }}>
            <Alert variant="danger">
              <Icon name="calendar" size={20} />
              <span class="min-w-0 flex-1">
                Стол забронирован с {formatTime(nb().startsAt)}: <b>{nb().customerName}</b>
                {nb().late ? ' — опаздывает' : ''}. Клиента без брони посадите за другой стол.
              </span>
            </Alert>
            <Show when={can('bookings.manage')}>
              <Button tone="primary" icon="check" block onClick={() => takeBooking(nb())}>
                Это {nb().customerName} — клиент пришёл
              </Button>
            </Show>
          </div>
        )}
      </Show>
      <Show when={bookingSoon() && nextBooking()}>
        {(nb) => (
          <Alert variant="warning">
            <Icon name="calendar" size={20} />
            <span class="min-w-0 flex-1">
              В {formatTime(nb().startsAt)} бронь — {nb().customerName}. Время — не больше {minutesToBooking()} мин.
            </span>
          </Alert>
        )}
      </Show>

      <FormStep n={1} title="Время" aside={`${formatUZS(rateKind() === 'group' ? station.groupRate : (quote()?.hourlyRate ?? station.hourlyRate))}/час`}>
        <Show when={station.groupEnabled}>
          <Field label="Сколько человек">
            <div class={qtyBox}>
              <button type="button" onClick={fewer} aria-label="Меньше">
                <Icon name="minus" size={20} />
              </button>
              <b style={{ 'font-size': '22px' }}>{players()}</b>
              <button type="button" onClick={more} aria-label="Больше">
                <Icon name="plus" size={20} />
              </button>
            </div>
          </Field>
          <Field label="Тариф">
            <Segmented
              block
              value={rateKind()}
              onChange={setRateKind}
              options={[
                { value: 'standard', label: `Стандарт · ${formatUZS(station.hourlyRate)}` },
                { value: 'group', label: `3+ чел · ${formatUZS(station.groupRate)}`, disabled: players() < 3 },
              ]}
            />
          </Field>
        </Show>

        <Field label="Режим" error={form.of('minutes', 'amount', 'packageId')}>
          <Segmented
            block
            value={mode()}
            onChange={setMode}
            options={[
              { value: 'unlimited', label: 'Без лимита' },
              { value: 'time', label: 'По времени' },
              { value: 'amount', label: 'По сумме' },
              ...(packages().length ? [{ value: 'package' as SessionMode, label: 'Пакет' }] : []),
            ]}
          />
        </Field>

        <Show when={mode() === 'time'}>
          <Show when={timeChips().length > 0}>
            <Chips options={timeChips().map((m) => ({ value: m, label: formatDuration(m) }))} value={timeChips().includes(minutes() ?? 0) ? minutes() : null} onChange={setMinutes} />
          </Show>
          {/* Точное время — кнопками, шаг 15 минут; перед бронью — не дольше, чем до её начала */}
          <Field label="Время" error={form.of('minutes')}>
            <DurationStepper value={minutes()} onChange={setMinutes} min={Math.min(15, timeMax())} max={timeMax()} step={15} />
          </Field>
        </Show>

        <Show when={mode() === 'amount'}>
          <Chips options={AMOUNT_CHIPS.map((a) => ({ value: a, label: formatUZS(a) }))} value={amount()} onChange={setAmount} />
          <Field label="Своя сумма" error={form.of('amount')}>
            <MoneyInput value={amount()} onChange={setAmount} />
          </Field>
        </Show>

        <Show when={mode() === 'package'}>
          <RadioGroup value={packageId() === null ? '' : String(packageId())} onValueChange={(v) => setPackageId(Number(v))}>
            <For each={packages()}>
              {(p) => (
                <RadioCard value={String(p.id)} disabled={!p.availableNow}>
                  <span class="min-w-0 flex-1">
                    <span class={itemTitle}>{p.name}</span>
                    <span class={itemSub} style={{ display: 'block' }}>
                      {p.kind === 'until' ? `до ${p.untilTime}` : formatDuration(p.minutes ?? 0)}
                      {!p.availableNow && p.availableFrom ? ` · доступен ${p.availableFrom}–${p.availableTo}` : ''}
                    </span>
                  </span>
                  <b class="tabular-nums">{formatUZS(p.price)}</b>
                </RadioCard>
              )}
            </For>
          </RadioGroup>
        </Show>

        <Show when={quoteLine() || quoteErr()}>
          <Alert variant={quoteErr() ? 'danger' : 'info'}>
            <Icon name={quoteErr() ? 'alert' : 'timer'} size={20} />
            <span>{quoteErr() || quoteLine()}</span>
          </Alert>
        </Show>
      </FormStep>

      <FormStep n={2} title="Клиент" aside="необязательно">
        <CustomerPicker value={customer()} onChange={setCustomer} label="Кто играет" />
        <MoreFields label="Дополнительно" summary={lateMax() > 0 ? 'комментарий, «клиенты уже играют»' : 'комментарий'} defaultOpen={lateOn() || !!note()}>
          <Field label="Комментарий">
            <Input type="text" value={note()} maxLength={300} placeholder="Необязательно" onInput={(e) => setNote(e.currentTarget.value)} />
          </Field>
          <Show when={lateMax() > 0}>
            <Card class={cn('flex flex-col gap-2.5 px-3 py-2.5', lateOn() && 'border-[color-mix(in_srgb,var(--debt)_45%,transparent)]')}>
              <Switch checked={lateOn()} onChange={setLateOn} label="Клиенты уже играют" description="Не включили время вовремя — отсчёт начнётся раньше, эти минуты войдут в оплату" />
              <Show when={lateOn()}>
                <Field label="Сколько уже играют *" error={form.of('lateMinutes')} hint={`Не больше ${lateMax()} мин · отсчёт с ${formatTime(new Date(Date.now() - late() * 60_000).toISOString())}`}>
                  <Chips options={LATE_CHIPS.filter((m) => m <= lateMax()).map((m) => ({ value: m, label: `${m} мин` }))} value={lateMin()} onChange={setLateMin} />
                  <div style={{ 'margin-top': '8px' }}>
                    <DurationStepper value={lateMin()} onChange={setLateMin} min={1} max={lateMax()} step={5} />
                  </div>
                </Field>
                <Field label="Почему с опозданием *" error={form.of('lateReason')} hint="Видно владельцу в истории и журнале">
                  <Chips options={LATE_REASONS.map((r) => ({ value: r, label: r }))} value={lateReason()} onChange={setLateReason} />
                  <Input type="text" value={lateReason()} maxLength={200} placeholder="Или своими словами" onInput={(e) => setLateReason(e.currentTarget.value)} style={{ 'margin-top': '8px' }} />
                </Field>
              </Show>
            </Card>
          </Show>
        </MoreFields>
      </FormStep>

      <Show when={limited() && quote()?.fixedAmount}>
        <FormStep n={3} title="Предоплата" aside={`время стоит ${formatUZS(quote()!.fixedAmount)}`}>
          <Segmented
            block
            value={prepay()}
            onChange={setPrepay}
            options={[
              { value: 'no', label: 'Нет' },
              { value: 'full', label: 'Всю сумму' },
              { value: 'part', label: 'Часть' },
            ]}
          />
          <Show when={prepay() === 'part'}>
            <div class="flex flex-col gap-2.5 mt-3">
              <Field
                label="Клиент вносит сейчас *"
                error={form.of('prepay')}
                hint={partAmount() && partAmount()! < quote()!.fixedAmount! ? `Остаток ${formatUZS(quote()!.fixedAmount! - partAmount()!)} — доплатит при закрытии` : 'Остаток клиент доплатит при закрытии'}
              >
                <MoneyInput value={partAmount()} onChange={setPartAmount} />
              </Field>
              <Chips
                options={[0.5, 0.25]
                  .map((k) => Math.ceil((quote()!.fixedAmount! * k) / 1000) * 1000)
                  .filter((v, i, arr) => v > 0 && v < quote()!.fixedAmount! && arr.indexOf(v) === i)
                  .map((v) => ({ value: v, label: formatUZS(v) }))}
                value={partAmount()}
                onChange={setPartAmount}
              />
              <Segmented
                block
                value={partMethod()}
                onChange={setPartMethod}
                options={[
                  { value: 'cash', label: 'Наличные' },
                  { value: 'card', label: 'Карта' },
                ]}
              />
            </div>
          </Show>
          <Show when={prepay() === 'full'}>
            <div class="mt-3">
              <PaymentPicker total={quote()!.fixedAmount!} value={payChoice()} onChange={setPayChoice} canDebt={can('debts.manage')} allowMixed={false} overrideError={form.of('overrideReason')} debtError={form.of('debt')} />
              <Show when={prepayErr()}>
                <div class={cn(fieldMsg, 'mt-3')}>{prepayErr()}</div>
              </Show>
            </div>
          </Show>
        </FormStep>
      </Show>
    </Sheet>
  );
}
