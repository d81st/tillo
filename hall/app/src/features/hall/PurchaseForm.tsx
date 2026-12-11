import { createEffect, createMemo, createSignal, For, Match, on, onCleanup, Show, Switch } from 'solid-js';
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
export function PurchaseForm(props: { pc: PcView; session?: SessionView; onDone: () => void; booking?: Booking; override?: boolean }) {
  const { data, refresh, serverNow } = useHall();
  const toast = useToast();
  const packages = createMemo(() => (data()?.packages ?? []).filter((p) => !p.zone || p.zone === props.pc.zone));

  const [mode, setMode] = createSignal<Mode>('time');
  const [minutes, setMinutes] = createSignal(60);
  const [custom, setCustom] = createSignal(false);
  const [hours, setHours] = createSignal('');
  const [mins, setMins] = createSignal('');
  const [amount, setAmount] = createSignal('');
  const [packageId, setPackageId] = createSignal<number | null>(null);
  const [guest, setGuest] = createSignal(props.booking?.guestName ?? '');
  // Гость с аккаунтом: у новой сессии его выбирает кассир, у продления он уже записан в сессии
  const [account, setAccount] = createSignal<GuestView | null>(null);
  const sessionBalance = useGuestBalance(() => props.session?.guestId);
  const balance = () => (props.session ? sessionBalance() : (account()?.balance ?? 0));
  const [pay, setPay] = createSignal<PayState>(PAY_DEFAULT);
  const [quote, setQuote] = createSignal<Quote | null>(null);
  const [quoteError, setQuoteError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [again, setAgain] = createSignal(0);

  // По брони на гостя с аккаунтом — сразу подставляем аккаунт: цена со скидкой и оплата с баланса
  const bookedGuest = props.booking?.guestId;
  if (bookedGuest) void get<GuestCard>(`/guests/${bookedGuest}`).then((c) => setAccount(c.guest)).catch(() => {});

  const purchase = createMemo<Purchase | null>(() => {
    if (mode() === 'time') {
      const m = custom() ? toInt(hours()) * 60 + toInt(mins()) : minutes();
      return m > 0 ? { mode: 'time', minutes: m } : null;
    }
    if (mode() === 'amount') return toInt(amount()) > 0 ? { mode: 'amount', amount: toInt(amount()) } : null;
    if (mode() === 'package') {
      const id = packageId();
      return id ? { mode: 'package', packageId: id } : null;
    }
    return null;
  });

  // Цена покупки — с небольшой задержкой, чтобы не спрашивать сервер на каждую цифру
  const key = createMemo(() => (purchase() ? JSON.stringify(purchase()) : ''));
  createEffect(
    on([key, () => props.session?.id, () => account()?.id, again], ([k, sessionId, accountId]) => {
      setQuote(null);
      setQuoteError(null);
      if (!k) return;
      let live = true;
      const t = setTimeout(() => {
        post<Quote>('/quote', { ...(sessionId ? { sessionId } : { pcId: props.pc.id, ...(accountId ? { guestId: accountId } : {}) }), purchase: JSON.parse(k) as Purchase })
          .then((q) => live && setQuote(q))
          .catch((err) => live && setQuoteError(errorText(err)));
      }, 200);
      onCleanup(() => {
        live = false;
        clearTimeout(t);
      });
    }),
  );

  const payment = () => {
    const q = quote();
    return q ? paymentOf(pay(), q.amount, balance()) : null;
  };
  const unlimited = () => mode() === 'unlimited';
  const ready = () => unlimited() || (!!quote() && !!payment());

  // Когда закончится купленное: у новой сессии — от этой минуты, у продления — от конца оплаченного
  const endsAt = () => {
    const q = quote();
    const s = props.session;
    if (!q) return null;
    if (s) return s.status === 'active' && s.endsAt !== null ? s.endsAt + q.minutes * 60_000 : null;
    return serverNow() + q.minutes * 60_000;
  };

  const submit = async () => {
    if (!ready()) return;
    setBusy(true);
    const s = props.session;
    try {
      if (s) await post(`/sessions/${s.id}/extend`, { purchase: purchase(), payment: payment() });
      else {
        const acc = account();
        const who = acc ? { guestId: acc.id } : { guestName: guest() };
        const extra = { ...(props.booking ? { bookingId: props.booking.id } : {}), ...(props.override ? { ignoreBooking: true } : {}) };
        await post('/sessions', unlimited() ? { pcId: props.pc.id, ...who, ...extra } : { pcId: props.pc.id, ...who, purchase: purchase(), payment: payment(), ...extra });
      }
      toast.ok(s ? `${props.pc.name}: продлено на ${duration(quote()?.minutes ?? 0)}` : `${props.pc.name}: время пошло`);
      await refresh();
      props.onDone();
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
    <div class="space-y-4">
      <Show when={!props.session}>
        <GuestPicker name={guest()} onName={setGuest} guest={account()} onGuest={setAccount} />
      </Show>

      <Segmented
        value={mode()}
        onChange={setMode}
        options={[
          { value: 'time' as Mode, label: 'Время' },
          { value: 'amount' as Mode, label: 'Сумма' },
          { value: 'package' as Mode, label: 'Пакет', disabled: packages().length === 0 },
          ...(props.session ? [] : [{ value: 'unlimited' as Mode, label: 'Без лимита' }]),
        ]}
      />

      <Switch>
        <Match when={mode() === 'time'}>
          <div class="space-y-3">
            <div class="grid grid-cols-3 gap-2">
              <For each={QUICK_MINUTES}>
                {(m) => (
                  <Chip
                    active={!custom() && minutes() === m}
                    onClick={() => {
                      setCustom(false);
                      setMinutes(m);
                    }}
                  >
                    {duration(m)}
                  </Chip>
                )}
              </For>
              <Chip active={custom()} onClick={() => setCustom(true)}>
                Другое
              </Chip>
            </div>
            <Show when={custom()}>
              <div class="grid grid-cols-2 gap-2">
                <Field label="Часов">
                  <Input inputMode="numeric" class="num" value={hours()} onValue={(v) => setHours(v.replace(/\D/g, '').slice(0, 2))} placeholder="0" autofocus />
                </Field>
                <Field label="Минут">
                  <Input inputMode="numeric" class="num" value={mins()} onValue={(v) => setMins(v.replace(/\D/g, '').slice(0, 2))} placeholder="0" />
                </Field>
              </div>
            </Show>
          </div>
        </Match>

        <Match when={mode() === 'amount'}>
          <div class="space-y-3">
            <Field label="Гость даёт" hint="Времени будет столько, на сколько хватит этой суммы">
              <MoneyInput value={amount()} onChange={setAmount} placeholder="0" autofocus />
            </Field>
            <div class="grid grid-cols-4 gap-2">
              <For each={QUICK_AMOUNTS}>
                {(a) => (
                  <Chip active={toInt(amount()) === a} onClick={() => setAmount(String(a).replace(/\B(?=(\d{3})+(?!\d))/g, ' '))}>
                    {a / 1000}к
                  </Chip>
                )}
              </For>
            </div>
          </div>
        </Match>

        <Match when={mode() === 'package'}>
          <div class="space-y-2">
            <For each={packages()}>
              {(p) => (
                <button
                  type="button"
                  onClick={() => setPackageId(p.id)}
                  class={cn('flex w-full items-center justify-between gap-3 rounded-[12px] border px-4 py-3 text-left transition', packageId() === p.id ? 'border-accent bg-accent-soft' : 'border-border bg-surface-2 hover:bg-surface-3')}
                >
                  <span class="min-w-0">
                    <span class="block truncate font-bold">{p.name}</span>
                    <span class="block text-[13px] text-muted">
                      {packageNote(p)}
                      {p.saleFrom !== null && p.saleTo !== null && ` · продаётся ${minuteClock(p.saleFrom)}–${minuteClock(p.saleTo)}`}
                    </span>
                  </span>
                  <span class="num shrink-0 font-bold">{sum(p.price)}</span>
                </button>
              )}
            </For>
          </div>
        </Match>
      </Switch>

      <Show when={unlimited()}>
        <Note>Время идёт, пока гость не уйдёт. Оплата — при завершении, по сыгранным минутам{account() ? ': с баланса или деньгами' : ''}.</Note>
      </Show>

      <Show when={!unlimited()}>
        <div class="rounded-[12px] border border-border bg-surface-2 px-4 py-3">
          <Switch fallback={<div class="text-sm text-muted">{purchase() ? 'Считаю…' : mode() === 'package' ? 'Выберите пакет' : mode() === 'amount' ? 'Введите сумму' : 'Укажите время'}</div>}>
            <Match when={quoteError()}>
              <div class="text-sm font-semibold text-out">{quoteError()}</div>
            </Match>
            <Match when={quote()}>
              {(q) => (
                <div class="flex items-end justify-between gap-3">
                  <div>
                    <div class="text-[13px] text-muted">{props.session ? 'Продление' : 'Время'}</div>
                    <div class="font-bold">
                      {duration(q().minutes)}
                      <Show when={endsAt() !== null}>
                        <span class="ml-2 font-medium text-muted">до {clock(endsAt()!)}</span>
                      </Show>
                    </div>
                  </div>
                  <div class="text-right">
                    <div class="text-[13px] text-muted">К оплате</div>
                    <div class="num text-2xl leading-tight font-bold">{sum(q().amount)}</div>
                  </div>
                </div>
              )}
            </Match>
          </Switch>
        </div>
      </Show>

      <Show when={!unlimited() && quote() && quote()!.amount > 0}>
        <PaymentPicker value={pay()} onChange={setPay} amount={quote()!.amount} balance={balance()} />
      </Show>

      <Button variant="success" size="lg" class="w-full" disabled={!ready()} busy={busy()} onClick={() => void submit()}>
        {props.session ? 'Продлить' : 'Запустить время'}
        <Show when={!unlimited() && quote()}>
          <span class="num">· {sum(quote()!.amount)}</span>
        </Show>
      </Button>
    </div>
  );
}
