import { createEffect, createMemo, createResource, createSignal, For, on, onCleanup, Show } from 'solid-js';
import { act, ApiError, get, phone, post, type StaffState, sum, time } from './api';
import Rack, { Cloth, type RackBall } from './rack';

type Station = StaffState['stations'][number];
const clock = (seconds: number) => {
  const m = Math.floor(Math.abs(seconds) / 60);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
};

function Login(props: { onDone: () => void }) {
  const [error, setError] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget as HTMLFormElement);
    setBusy(true);
    setError('');
    await post('/login', { username: f.get('login'), password: f.get('password') }).then(props.onDone, (err: Error) => setError(err.message));
    setBusy(false);
  };
  return (
    <Cloth class="login">
      <form class="panel" onSubmit={submit}>
        <h1>Вход в смену</h1>
        <label>
          Логин
          <input name="login" autocomplete="username" autocapitalize="none" required />
        </label>
        <label>
          Пароль
          <input name="password" type="password" autocomplete="current-password" required />
        </label>
        <Show when={error()}>
          <p class="error" role="alert">
            {error()}
          </p>
        </Show>
        <button class="btn" disabled={busy()}>
          {busy() ? 'Входим…' : 'Войти'}
        </button>
      </form>
    </Cloth>
  );
}

/** Рабочее место кассира: шары — столы, справа — одно действие для выбранного */
export default function Staff() {
  const [state, setState] = createSignal<StaffState | null>(null);
  const [out, setOut] = createSignal(false);
  const [lost, setLost] = createSignal('');
  const [said, setSaid] = createSignal<{ text: string; bad?: boolean } | null>(null);
  const [picked, setPicked] = createSignal<number | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [now, setNow] = createSignal(Date.now());
  let taken = Date.now();

  const load = () =>
    get<StaffState>('/staff').then(
      (s) => {
        taken = Date.now();
        setState(s);
        setOut(false);
        setLost('');
      },
      (e: Error) => {
        // Вход закончился или его не было
        if (e instanceof ApiError && ['LOGIN', 'SESSION_EXPIRED', 'EMPLOYEE_OFF'].includes(e.code)) setOut(true);
        else setLost(e.message);
      },
    );
  void load();
  const poll = setInterval(() => !document.hidden && !out() && void load(), 4_000);
  const tick = setInterval(() => setNow(Date.now()), 1_000);
  onCleanup(() => (clearInterval(poll), clearInterval(tick)));

  let quiet: ReturnType<typeof setTimeout> | undefined;
  const say = (text: string, bad = false) => {
    setSaid({ text, bad });
    clearTimeout(quiet);
    quiet = setTimeout(() => setSaid(null), bad ? 9_000 : 5_000);
  };
  /** Действие: пока идёт — кнопки ждут; связь пропала — повтор с тем же ключом, второй раз не проведётся */
  const run = async (what: (once: string) => Promise<unknown>, ok: string | ((r: unknown) => string)) => {
    if (busy()) return false;
    setBusy(true);
    const once = crypto.randomUUID();
    try {
      const r = await what(once).catch((e: unknown) => {
        if (e instanceof ApiError && e.code === 'NO_LINK') return new Promise((r) => setTimeout(r, 1500)).then(() => what(once));
        throw e;
      });
      say(typeof ok === 'string' ? ok : ok(r));
      return true;
    } catch (e) {
      say((e as Error).message, true);
      return false;
    } finally {
      await load();
      setBusy(false);
    }
  };

  const stations = createMemo(() => (state()?.stations ?? []).filter((s) => s.isActive).sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id));
  const station = () => stations().find((s) => s.id === picked()) ?? null;
  const waiting = (id: number) => state()?.bookings.filter((b) => b.stationId === id && b.status === 'booked').sort((a, b) => a.startsAt.localeCompare(b.startsAt)) ?? [];
  const near = (id: number) => waiting(id).find((b) => Date.parse(b.startsAt) - now() < 3_600_000);
  /** Сколько осталось (или уже идёт): между ответами кассы считаем сами */
  const left = (s: Station) => {
    const a = s.activeSession!;
    const passed = a.pausedAt ? 0 : (now() - taken) / 1000;
    return a.remainingSeconds === null ? null : a.remainingSeconds - passed;
  };
  const under = (s: Station) => {
    const a = s.activeSession;
    if (!a) {
      const b = near(s.id);
      return b ? `к ${time(b.startsAt)}` : '';
    }
    if (a.pausedAt) return 'пауза';
    const l = left(s);
    return l === null ? `идёт ${clock(a.minutes * 60 + (now() - taken) / 1000)}` : l > 0 ? `ещё ${clock(l + 59)}` : 'вышло';
  };
  const balls = (): RackBall[] =>
    stations().map((s, i) => {
      const l = s.activeSession ? left(s) : null;
      return { id: s.id, no: i + 1, gone: !!s.activeSession, label: `${s.name}: ${under(s) || 'свободно'}`, under: under(s), mark: l !== null && l <= 0 ? 'late' : !s.activeSession && near(s.id) ? 'booked' : undefined };
    });

  return (
    <Show when={!out()} fallback={<Login onDone={() => void load()} />}>
      <Show when={state()} fallback={<Cloth class="login"><p class="wait">{lost() || 'Открываем смену…'}</p></Cloth>}>
        {(s) => (
          <div class="desk">
            <Cloth>
              <Rack balls={balls()} picked={picked()} onPick={setPicked} />
            </Cloth>
            <div class="work">
              <Show when={lost()}>
                <p class="stale">{lost()}</p>
              </Show>
              <Show when={s().shift} fallback={<OpenShift busy={busy()} run={run} />}>
                <Show when={station()} keyed={false} fallback={<Today state={s()} stations={stations()} onPick={setPicked} busy={busy()} run={run} />}>
                  {(st) => (
                    <Show when={st().id} keyed>
                      <Show
                        when={st().activeSession}
                        fallback={<Start station={st()} bookings={waiting(st().id)} busy={busy()} run={run} onClose={() => setPicked(null)} />}
                      >
                        <Playing station={st()} left={left(st())} products={s().products} busy={busy()} run={run} onClose={() => setPicked(null)} />
                      </Show>
                    </Show>
                  )}
                </Show>
              </Show>
            </div>
            <Show when={said()}>
              {(m) => (
                <p class="said" classList={{ bad: m().bad }} role={m().bad ? 'alert' : 'status'}>
                  {m().text}
                </p>
              )}
            </Show>
          </div>
        )}
      </Show>
    </Show>
  );
}

type Run = (what: (once: string) => Promise<unknown>, ok: string | ((r: unknown) => string)) => Promise<boolean>;
const digits = (v: string) => Number(v.replace(/\D/g, ''));

function OpenShift(props: { busy: boolean; run: Run }) {
  const [cash, setCash] = createSignal('');
  return (
    <form
      class="panel"
      onSubmit={(e) => {
        e.preventDefault();
        void props.run((once) => act('/shifts/open', { cashStart: digits(cash()), checklist: [], note: '' }, once), 'Смена открыта. Хорошей работы!');
      }}
    >
      <h1>Смена закрыта</h1>
      <label>
        Сколько наличных в кассе
        <input inputmode="numeric" value={cash()} placeholder="0" onInput={(e) => setCash(e.currentTarget.value ? digits(e.currentTarget.value).toLocaleString('ru-RU') : '')} />
      </label>
      <button class="btn" disabled={props.busy}>
        Открыть смену
      </button>
    </form>
  );
}

function Start(props: { station: Station; bookings: StaffState['bookings']; busy: boolean; run: Run; onClose: () => void }) {
  const [hours, setHours] = createSignal<number | null>(null);
  // Цену часа говорит касса: днём и вечером она разная
  const [quote] = createResource(() => act('/club/sessions/quote', { stationId: props.station.id, mode: 'unlimited', lateMinutes: 0 }));
  const start = (extra: { bookingId?: number; minutes?: number } = {}) => {
    const minutes = extra.minutes ?? (hours() ? hours()! * 60 : undefined);
    return props.run(
      (once) => act('/club/sessions/start', { stationId: props.station.id, mode: minutes ? 'time' : 'unlimited', minutes, bookingId: extra.bookingId, note: '', lateMinutes: 0, lateReason: '' }, once),
      `${props.station.name}: время пошло`,
    );
  };
  return (
    <div class="panel">
      <div class="panel-head">
        <h1>{props.station.name}</h1>
        <button type="button" class="link" onClick={() => props.onClose()}>
          Закрыть
        </button>
      </div>
      <p class="big">Свободно, {sum((quote.error ? undefined : quote())?.hourlyRate ?? props.station.hourlyRate)} в час</p>
      <div class="list">
      <For each={props.bookings.slice(0, 3)}>
        {(b) => (
          <div class="booked-row">
            <span>
              <b>{time(b.startsAt)}</b> {b.customerName}, {phone(b.customerPhone)}
            </span>
            <button type="button" class="btn quiet" disabled={props.busy} onClick={() => void start({ bookingId: b.id, minutes: b.unlimited ? undefined : b.minutes })}>
              Гость пришёл
            </button>
          </div>
        )}
      </For>
      </div>
      <fieldset>
        <legend>На сколько</legend>
        <div class="chips">
          <button type="button" class="chip" aria-pressed={hours() === null} onClick={() => setHours(null)}>
            Без лимита
          </button>
          <For each={[1, 2, 3, 4]}>
            {(h) => (
              <button type="button" class="chip" aria-pressed={hours() === h} onClick={() => setHours(h)}>
                {h} ч
              </button>
            )}
          </For>
        </div>
      </fieldset>
      <button type="button" class="btn" disabled={props.busy} onClick={() => void start()}>
        Включить
      </button>
    </div>
  );
}

function Playing(props: { station: Station; left: number | null; products: StaffState['products']; busy: boolean; run: Run; onClose: () => void }) {
  const a = () => props.station.activeSession!;
  const [pay, setPay] = createSignal<{ due: number; at: string; bar: number; time: number; minutes: number } | null>(null);
  // Счёт показан на этот момент: пока гость достаёт деньги, сумма не меняется
  const bill = () =>
    props.run(
      async () => {
        const p = await act('/club/sessions/preview', { id: a().id });
        setPay({ due: p.remainingToPay, at: p.serverNow, bar: p.barAmount, time: p.amount, minutes: p.minutes });
      },
      () => 'Счёт готов',
    );
  const close = (method: 'cash' | 'card') =>
    props.run(
      (once) => act('/club/sessions/close', { id: a().id, payRest: method, billAt: pay()!.at, refundMethod: 'cash', note: '' }, once),
      `${props.station.name}: ${sum(pay()!.due)} ${method === 'cash' ? 'наличными' : 'картой'}. Свободно`,
    );
  const extend = () => props.run((once) => act('/club/sessions/extend', { id: a().id, minutes: 30 }, once), 'Добавили 30 минут');
  const pause = () => props.run((once) => act(a().pausedAt ? '/club/sessions/resume' : '/club/sessions/pause', { id: a().id }, once), a().pausedAt ? 'Время снова идёт' : 'Время остановлено');
  const sell = (p: StaffState['products'][number]) =>
    props.run((once) => act('/sales/create', { items: [{ productId: p.id, qty: 1 }], ref: { type: 'session', id: a().id }, note: '' }, once), `${p.name} — в счёт ${props.station.name}`);
  const goods = () => props.products.filter((p) => p.isActive && p.forSale && !p.outOfStock && p.price > 0 && !p.byWeight).slice(0, 8);

  return (
    <div class="panel">
      <div class="panel-head">
        <h1>{props.station.name}</h1>
        <button type="button" class="link" onClick={() => (pay() ? setPay(null) : props.onClose())}>
          {pay() ? 'Назад' : 'Закрыть'}
        </button>
      </div>
      <Show
        when={pay()}
        fallback={
          <>
            <div class="meter" classList={{ late: props.left !== null && props.left <= 0 }}>
              <b>{props.left === null ? clock(a().minutes * 60) : props.left > 0 ? clock(props.left + 59) : 'Время вышло'}</b>
              <span>
                {props.left === null ? 'играют' : props.left > 0 ? 'осталось' : 'продлите или рассчитайте'}, с {time(a().startedAt)}
                {a().customerName ? `, ${a().customerName}` : ''}
              </span>
            </div>
            <div class="pair">
              <button type="button" class="btn quiet" disabled={props.busy || props.left === null} onClick={extend}>
                Ещё 30 минут
              </button>
              <button type="button" class="btn quiet" disabled={props.busy} onClick={pause}>
                {a().pausedAt ? 'Продолжить' : 'Пауза'}
              </button>
            </div>
            <Show when={goods().length}>
              <fieldset>
                <legend>Бар — в счёт{a().barAmount ? `, уже ${sum(a().barAmount)}` : ''}</legend>
                <div class="goods">
                  <For each={goods()}>
                    {(p) => (
                      <button type="button" disabled={props.busy} onClick={() => void sell(p)}>
                        {p.name}
                        <small>{sum(p.price)}</small>
                      </button>
                    )}
                  </For>
                </div>
              </fieldset>
            </Show>
            <button type="button" class="btn" disabled={props.busy} onClick={() => void bill()}>
              Рассчитать
            </button>
          </>
        }
      >
        {(p) => (
          <>
            <p class="due">{sum(p().due)}</p>
            <p>
              Время {clock(p().minutes * 60)} — {sum(p().time)}
              {p().bar ? `, бар — ${sum(p().bar)}` : ''}
            </p>
            <Show
              when={p().due > 0}
              fallback={
                <button type="button" class="btn" disabled={props.busy} onClick={() => void close('cash')}>
                  Освободить стол
                </button>
              }
            >
              <div class="pair">
                <button type="button" class="btn" disabled={props.busy} onClick={() => void close('cash')}>
                  Наличные
                </button>
                <button type="button" class="btn" disabled={props.busy} onClick={() => void close('card')}>
                  Карта
                </button>
              </div>
            </Show>
          </>
        )}
      </Show>
    </div>
  );
}

function Today(props: { state: StaffState; stations: Station[]; onPick: (id: number) => void; busy: boolean; run: Run }) {
  const shift = () => props.state.shift!;
  const [closing, setClosing] = createSignal(false);
  const [cash, setCash] = createSignal('');
  const playing = () => props.stations.filter((s) => s.activeSession).length;
  const next = () => props.state.bookings.filter((b) => b.status === 'booked').sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  createEffect(on(() => shift().id, () => setClosing(false), { defer: true }));
  const close = (e: SubmitEvent) => {
    e.preventDefault();
    void props.run(
      (once) => act('/shifts/close', { cashActual: digits(cash()), note: '', handoverNote: '', checklist: [] }, once),
      (r) => {
        const d = (r as { discrepancy: number | null }).discrepancy ?? 0;
        return d === 0 ? 'Смена закрыта, касса сошлась' : `Смена закрыта. ${d > 0 ? 'Лишние' : 'Не хватает'} ${sum(Math.abs(d))}`;
      },
    );
  };
  return (
    <div class="panel">
      <h1>Выберите шар</h1>
      <p>
        Играют {playing()} из {props.stations.length}. Смена с {time(shift().openedAt!)}, {shift().openedBy}.
      </p>
      <Show when={next().length}>
        <h2>Ждём гостей</h2>
        <div class="list">
        <For each={next().slice(0, 6)}>
          {(b) => (
            <button type="button" class="booked-row" onClick={() => props.onPick(b.stationId)}>
              <span>
                <b>{time(b.startsAt)}</b> {b.customerName}
              </span>
              <span>{b.stationName}</span>
            </button>
          )}
        </For>
        </div>
      </Show>
      <dl class="till">
        <div>
          <dt>Наличные в кассе</dt>
          <dd>{sum(shift().expectedCash)}</dd>
        </div>
        <div>
          <dt>Картой</dt>
          <dd>{sum(shift().card.net)}</dd>
        </div>
      </dl>
      <Show
        when={closing()}
        fallback={
          <div class="pair">
            <button type="button" class="btn quiet" disabled={props.busy} onClick={() => setClosing(true)}>
              Закрыть смену
            </button>
            <button type="button" class="btn quiet" onClick={() => void post('/logout', {}).finally(() => location.reload())}>
              Выйти
            </button>
          </div>
        }
      >
        <form onSubmit={close}>
          <label>
            Пересчитайте наличные
            <input inputmode="numeric" value={cash()} required onInput={(e) => setCash(e.currentTarget.value ? digits(e.currentTarget.value).toLocaleString('ru-RU') : '')} />
          </label>
          <div class="pair">
            <button class="btn" disabled={props.busy}>
              Закрыть смену
            </button>
            <button type="button" class="btn quiet" onClick={() => setClosing(false)}>
              Не сейчас
            </button>
          </div>
        </form>
      </Show>
    </div>
  );
}
