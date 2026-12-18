import { useEffect, useMemo, useState } from 'react';
import { ApiError, errorText, get, post } from '../../shared/api';
import { clock, duration, minuteClock, sum, toInt } from '../../shared/format';
import { useHall } from '../../shared/hall';
import type { Booking, GuestCard, GuestView, Package, PcView, Purchase, Quote, SessionView } from '../../shared/types';
import { Button, Chip, cn, Field, Input, MoneyInput, Note, Segmented, useToast } from '../../shared/ui';
import { GuestPicker } from '../guests/GuestPicker';
import { useGuestBalance } from '../guests/useGuestBalance';
import { PAY_DEFAULT, paymentOf, PaymentPicker, type PayState } from './PaymentPicker';

/**
 * Продажа времени: новому гостю (session нет) или продление идущей сессии.
 * Цену считает сервер зала — касса показывает её до оплаты и отправляет ту же покупку.
 */

type Mode = 'time' | 'amount' | 'package' | 'unlimited';

const QUICK_MINUTES = [30, 60, 120, 180, 300];
const QUICK_AMOUNTS = [5_000, 10_000, 20_000, 50_000];

const packageNote = (p: Package): string => (p.minutes !== null ? duration(p.minutes) : `до ${minuteClock(p.untilMinute ?? 0)}`);

/** booking — сажаем гостя по брони (имя и аккаунт подставляются, бронь закроется); override — сажаем другого, несмотря на бронь */
export function PurchaseForm({ pc, session, onDone, booking, override }: { pc: PcView; session?: SessionView; onDone: () => void; booking?: Booking; override?: boolean }) {
  const { data, refresh, serverNow } = useHall();
  const toast = useToast();
  const packages = useMemo(() => (data?.packages ?? []).filter((p) => !p.zone || p.zone === pc.zone), [data, pc.zone]);

  const [mode, setMode] = useState<Mode>('time');
  const [minutes, setMinutes] = useState(60);
  const [custom, setCustom] = useState(false);
  const [hours, setHours] = useState('');
  const [mins, setMins] = useState('');
  const [amount, setAmount] = useState('');
  const [packageId, setPackageId] = useState<number | null>(null);
  const [guest, setGuest] = useState(booking?.guestName ?? '');
  // Гость с аккаунтом: у новой сессии его выбирает кассир, у продления он уже записан в сессии
  const [account, setAccount] = useState<GuestView | null>(null);
  const sessionBalance = useGuestBalance(session?.guestId);
  const balance = session ? sessionBalance : (account?.balance ?? 0);
  const [pay, setPay] = useState<PayState>(PAY_DEFAULT);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [again, setAgain] = useState(0);
  // По брони на гостя с аккаунтом — сразу подставляем аккаунт: цена со скидкой и оплата с баланса
  useEffect(() => {
    if (!booking?.guestId) return;
    void get<GuestCard>(`/guests/${booking.guestId}`).then((c) => setAccount(c.guest)).catch(() => {});
  }, [booking?.guestId]);

  const purchase: Purchase | null = useMemo(() => {
    if (mode === 'time') {
      const m = custom ? toInt(hours) * 60 + toInt(mins) : minutes;
      return m > 0 ? { mode: 'time', minutes: m } : null;
    }
    if (mode === 'amount') return toInt(amount) > 0 ? { mode: 'amount', amount: toInt(amount) } : null;
    if (mode === 'package') return packageId ? { mode: 'package', packageId } : null;
    return null;
  }, [mode, custom, hours, mins, minutes, amount, packageId]);

  // Цена покупки — с небольшой задержкой, чтобы не спрашивать сервер на каждую цифру
  const key = purchase ? JSON.stringify(purchase) : '';
  const sessionId = session?.id;
  const accountId = account?.id;
  useEffect(() => {
    setQuote(null);
    setQuoteError(null);
    if (!key) return;
    let live = true;
    const t = setTimeout(() => {
      post<Quote>('/quote', { ...(sessionId ? { sessionId } : { pcId: pc.id, ...(accountId ? { guestId: accountId } : {}) }), purchase: JSON.parse(key) as Purchase })
        .then((q) => live && setQuote(q))
        .catch((err) => live && setQuoteError(errorText(err)));
    }, 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [key, pc.id, sessionId, accountId, again]);

  const payment = quote ? paymentOf(pay, quote.amount, balance) : null;
  const unlimited = mode === 'unlimited';
  const ready = unlimited || (!!quote && !!payment);

  // Когда закончится купленное: у новой сессии — от этой минуты, у продления — от конца оплаченного
  const endsAt = quote ? (session ? (session.status === 'active' && session.endsAt !== null ? session.endsAt + quote.minutes * 60_000 : null) : serverNow() + quote.minutes * 60_000) : null;

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      if (session) await post(`/sessions/${session.id}/extend`, { purchase, payment });
      else {
        const who = account ? { guestId: account.id } : { guestName: guest };
        const extra = { ...(booking ? { bookingId: booking.id } : {}), ...(override ? { ignoreBooking: true } : {}) };
        await post('/sessions', unlimited ? { pcId: pc.id, ...who, ...extra } : { pcId: pc.id, ...who, purchase, payment, ...extra });
      }
      toast.ok(session ? `${pc.name}: продлено на ${duration(quote?.minutes ?? 0)}` : `${pc.name}: время пошло`);
      await refresh();
      onDone();
    } catch (err) {
      // Цена могла смениться, пока кассир принимал деньги (перешли в другой тариф суток)
      if (err instanceof ApiError && err.code === 'PAYMENT_MISMATCH') {
        setAgain((n) => n + 1);
        toast.error(new Error('Цена изменилась — проверьте сумму и нажмите ещё раз'));
      } else toast.error(err);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {!session && <GuestPicker name={guest} onName={setGuest} guest={account} onGuest={setAccount} />}

      <Segmented
        value={mode}
        onChange={setMode}
        options={[
          { value: 'time' as Mode, label: 'Время' },
          { value: 'amount' as Mode, label: 'Сумма' },
          { value: 'package' as Mode, label: 'Пакет', disabled: packages.length === 0 },
          ...(session ? [] : [{ value: 'unlimited' as Mode, label: 'Без лимита' }]),
        ]}
      />

      {mode === 'time' && (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2">
            {QUICK_MINUTES.map((m) => (
              <Chip
                key={m}
                active={!custom && minutes === m}
                onClick={() => {
                  setCustom(false);
                  setMinutes(m);
                }}
              >
                {duration(m)}
              </Chip>
            ))}
            <Chip active={custom} onClick={() => setCustom(true)}>
              Другое
            </Chip>
          </div>
          {custom && (
            <div className="grid grid-cols-2 gap-2">
              <Field label="Часов">
                <Input inputMode="numeric" className="num" value={hours} onChange={(e) => setHours(e.target.value.replace(/\D/g, '').slice(0, 2))} placeholder="0" autoFocus />
              </Field>
              <Field label="Минут">
                <Input inputMode="numeric" className="num" value={mins} onChange={(e) => setMins(e.target.value.replace(/\D/g, '').slice(0, 2))} placeholder="0" />
              </Field>
            </div>
          )}
        </div>
      )}

      {mode === 'amount' && (
        <div className="space-y-3">
          <Field label="Гость даёт" hint="Времени будет столько, на сколько хватит этой суммы">
            <MoneyInput value={amount} onChange={setAmount} placeholder="0" autoFocus />
          </Field>
          <div className="grid grid-cols-4 gap-2">
            {QUICK_AMOUNTS.map((a) => (
              <Chip key={a} active={toInt(amount) === a} onClick={() => setAmount(String(a).replace(/\B(?=(\d{3})+(?!\d))/g, ' '))}>
                {a / 1000}к
              </Chip>
            ))}
          </div>
        </div>
      )}

      {mode === 'package' && (
        <div className="space-y-2">
          {packages.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPackageId(p.id)}
              className={cn('flex w-full items-center justify-between gap-3 rounded-[12px] border px-4 py-3 text-left transition', packageId === p.id ? 'border-accent bg-accent-soft' : 'border-border bg-surface-2 hover:bg-surface-3')}
            >
              <span className="min-w-0">
                <span className="block truncate font-bold">{p.name}</span>
                <span className="block text-[13px] text-muted">
                  {packageNote(p)}
                  {p.saleFrom !== null && p.saleTo !== null && ` · продаётся ${minuteClock(p.saleFrom)}–${minuteClock(p.saleTo)}`}
                </span>
              </span>
              <span className="num shrink-0 font-bold">{sum(p.price)}</span>
            </button>
          ))}
        </div>
      )}

      {unlimited && <Note>Время идёт, пока гость не уйдёт. Оплата — при завершении, по сыгранным минутам{account ? ': с баланса или деньгами' : ''}.</Note>}

      {!unlimited && (
        <div className="rounded-[12px] border border-border bg-surface-2 px-4 py-3">
          {quoteError ? (
            <div className="text-sm font-semibold text-out">{quoteError}</div>
          ) : quote ? (
            <div className="flex items-end justify-between gap-3">
              <div>
                <div className="text-[13px] text-muted">{session ? 'Продление' : 'Время'}</div>
                <div className="font-bold">
                  {duration(quote.minutes)}
                  {endsAt !== null && <span className="ml-2 font-medium text-muted">до {clock(endsAt)}</span>}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[13px] text-muted">К оплате</div>
                <div className="num text-2xl leading-tight font-bold">{sum(quote.amount)}</div>
              </div>
            </div>
          ) : (
            <div className="text-sm text-muted">{purchase ? 'Считаю…' : mode === 'package' ? 'Выберите пакет' : mode === 'amount' ? 'Введите сумму' : 'Укажите время'}</div>
          )}
        </div>
      )}

      {!unlimited && quote && quote.amount > 0 && <PaymentPicker value={pay} onChange={setPay} amount={quote.amount} balance={balance} />}

      <Button variant="success" size="lg" className="w-full" disabled={!ready} busy={busy} onClick={() => void submit()}>
        {session ? 'Продлить' : 'Запустить время'}
        {!unlimited && quote && <span className="num">· {sum(quote.amount)}</span>}
      </Button>
    </div>
  );
}
