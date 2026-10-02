import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../shared/api';
import { useAuth } from '../shared/auth';
import { useDebounced } from '../shared/hooks';
import { formatDuration, formatTime, formatUZS } from '../shared/format';
import { Icon } from '../shared/icons';
import { useSummary } from '../shared/summary';
import { Button, Chips, Field, MoneyInput, Segmented, Sheet, SheetActions, useAction, useFormError } from '../shared/ui';
import { intRange, money } from '../shared/validate';
import type { Package, SessionMode, Station } from '../shared/types';
import CustomerPicker, { emptyCustomer, type CustomerValue } from './CustomerPicker';
import PaymentPicker, { buildFixedSettlement, choiceError, initialChoice, type PaymentChoice } from './PaymentPicker';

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

export default function StartSessionSheet({ station, onClose, onDone }: { station: Station; onClose: () => void; onDone: () => void }) {
  const { can, hasModule } = useAuth();
  const { summary } = useSummary();
  const navigate = useNavigate();
  const { run, pending } = useAction();

  const [mode, setMode] = useState<SessionMode>('unlimited');
  const [minutes, setMinutes] = useState<number | null>(60);
  const [customMinutes, setCustomMinutes] = useState(false);
  const [amount, setAmount] = useState<number | null>(15000);
  const [packageId, setPackageId] = useState<number | null>(null);
  const [players, setPlayers] = useState(2);
  const [rateKind, setRateKind] = useState<'standard' | 'group'>('standard');
  const [customer, setCustomer] = useState<CustomerValue>({ ...emptyCustomer });
  const [note, setNote] = useState('');
  const [prepay, setPrepay] = useState(false);
  const [payChoice, setPayChoice] = useState<PaymentChoice>(initialChoice());
  const [packages, setPackages] = useState<Package[]>([]);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteErr, setQuoteErr] = useState('');

  const form = useFormError([
    ['minutes', mode === 'time' && intRange(minutes, 5, 1440, 'Время — от 5 минут до 24 часов')],
    ['amount', mode === 'amount' && money(amount, 'Укажите сумму')],
    ['packageId', mode === 'package' && !packageId && 'Выберите пакет'],
  ]);

  // Без модуля смен время запускается без смены (как и на сервере)
  const shiftOpen = !hasModule('shifts') || !!summary?.shift;

  useEffect(() => {
    api<Package[]>('/api/settings/packages?active=1')
      .then((ps) => setPackages(ps.filter((p) => !p.zone || p.zone === station.zone)))
      .catch(() => setPackages([]));
  }, [station.zone]);

  const quoteKey = useDebounced(JSON.stringify({ mode, minutes, amount, packageId, rateKind, players }), 250);
  useEffect(() => {
    const body = {
      stationId: station.id,
      mode,
      minutes: mode === 'time' ? minutes ?? undefined : undefined,
      amount: mode === 'amount' ? amount ?? undefined : undefined,
      packageId: mode === 'package' ? packageId ?? undefined : undefined,
      rateKind: station.groupEnabled ? rateKind : undefined,
      playersCount: station.groupEnabled ? players : undefined,
    };
    if ((mode === 'time' && !minutes) || (mode === 'amount' && !amount) || (mode === 'package' && !packageId)) {
      setQuote(null);
      return;
    }
    let alive = true;
    api<Quote>('/api/sessions/quote', { method: 'POST', body })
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
  const prepayErr = limited && prepay ? choiceError(payChoice, fixed, can('debts.manage')) : null;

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
      prepay: limited && prepay ? buildFixedSettlement(payChoice, fixed) : undefined,
    };
    const r = await run(() => api('/api/sessions/start', { method: 'POST', body }), {
      success: `Старт: ${station.name}`,
      onError: form.handle,
    });
    if (r) onDone();
  }

  return (
    <Sheet
      title={`Старт — ${station.name}`}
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
          disabled={!shiftOpen || !!prepayErr || !!quoteErr || (limited && prepay && !quote)}
        />
      }
    >
      {!shiftOpen && (
        <div className="notice notice-warning">
          <Icon name="alert" size={20} />
          <span className="grow">Старт невозможен: смена не открыта.</span>
          {can('shift.open') && (
            <Button tone="warning" size="sm" onClick={() => navigate('/shift')}>
              Открыть смену
            </Button>
          )}
        </div>
      )}

      <div className="row-between">
        <span className="muted">Тариф точки</span>
        <b className="num">
          {formatUZS(rateKind === 'group' ? station.groupRate : quote?.hourlyRate ?? station.hourlyRate)}/час
        </b>
      </div>

      {station.groupEnabled && (
        <>
          <Field label="Сколько человек">
            <div className="qty">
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
          <Chips
            options={[...TIME_CHIPS.map((m) => ({ value: m, label: formatDuration(m) })), { value: -1, label: 'Своё' }]}
            value={customMinutes ? -1 : minutes}
            onChange={(v) => {
              if (v === -1) setCustomMinutes(true);
              else {
                setCustomMinutes(false);
                setMinutes(v);
              }
            }}
          />
          {customMinutes && (
            <Field label="Минут" error={form.of('minutes')}>
              <input type="number" inputMode="numeric" min={5} max={1440} value={minutes ?? ''} onChange={(e) => setMinutes(e.target.value ? Number(e.target.value) : null)} />
            </Field>
          )}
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
        <div className="dest">
          {packages.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`radio-card ${packageId === p.id ? 'is-active' : ''}`}
              disabled={!p.availableNow}
              onClick={() => setPackageId(p.id)}
            >
              <span className="radio-dot" />
              <span className="grow">
                <span className="item-title">{p.name}</span>
                <span className="item-sub" style={{ display: 'block' }}>
                  {p.kind === 'until' ? `до ${p.untilTime}` : formatDuration(p.minutes ?? 0)}
                  {!p.availableNow && p.availableFrom ? ` · доступен ${p.availableFrom}–${p.availableTo}` : ''}
                </span>
              </span>
              <b className="num">{formatUZS(p.price)}</b>
            </button>
          ))}
        </div>
      )}

      {(quoteLine || quoteErr) && (
        <div className={`notice ${quoteErr ? 'notice-danger' : 'notice-info'}`}>
          <Icon name={quoteErr ? 'alert' : 'timer'} size={20} />
          <span>{quoteErr || quoteLine}</span>
        </div>
      )}

      <CustomerPicker value={customer} onChange={setCustomer} />

      <Field label="Комментарий">
        <input type="text" value={note} maxLength={300} placeholder="Необязательно" onChange={(e) => setNote(e.target.value)} />
      </Field>

      {limited && quote?.fixedAmount ? (
        <div className="card card-tight">
          <div className="row-between">
            <b>Предоплата {formatUZS(quote.fixedAmount)}</b>
            <Segmented
              value={prepay ? 'yes' : 'no'}
              onChange={(v) => setPrepay(v === 'yes')}
              options={[
                { value: 'no', label: 'Нет' },
                { value: 'yes', label: 'Да' },
              ]}
            />
          </div>
          {prepay && (
            <div className="mt">
              <PaymentPicker total={quote.fixedAmount} value={payChoice} onChange={setPayChoice} canDebt={can('debts.manage')} allowMixed={false} overrideError={form.of('overrideReason')} debtError={form.of('debt')} />
              {prepayErr && <div className="field-msg mt">{prepayErr}</div>}
            </div>
          )}
        </div>
      ) : null}
    </Sheet>
  );
}
