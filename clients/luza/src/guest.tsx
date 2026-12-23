import { createEffect, createResource, createSignal, For, on, onCleanup, Show } from 'solid-js';
import type { Hall, HallTable, Slot } from '../server/types';
import { ApiError, get, phone, plural, post, sum, time } from './api';
import Rack, { Cloth, type RackBall } from './rack';

const DAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const dayName = (date: string, i: number) => {
  if (i === 0) return 'Сегодня';
  if (i === 1) return 'Завтра';
  const d = new Date(`${date}T12:00:00Z`);
  return `${DAYS[d.getUTCDay()]}, ${d.getUTCDate()}`;
};
/** 31 — будни, 96 — выходные: дни недели битами с понедельника */
const maskName = (m: number) => (m === 127 ? 'каждый день' : m === 31 ? 'по будням' : m === 96 ? 'по выходным' : [1, 2, 3, 4, 5, 6, 0].filter((_, i) => m & (1 << i)).map((d) => DAYS[d]).join(', '));

/** Час стоит по-разному днём и вечером: тарифы — уже по важности, первый подходящий и действует */
function priceAt(hall: Hall, table: HallTable, at: string): number {
  const local = new Date(Date.parse(at) + 5 * 3_600_000).toISOString();
  const hhmm = local.slice(11, 16);
  const day = (new Date(`${local.slice(0, 10)}T12:00:00Z`).getUTCDay() + 6) % 7;
  const inside = (from: string, to: string) => (from < to ? hhmm >= from && hhmm < to : hhmm >= from || hhmm < to);
  return hall.rates.find((r) => (!r.zone || r.zone === table.zone) && r.days & (1 << day) && inside(r.from, r.to))?.price ?? table.price;
}

function Booking(props: { table: HallTable; hall: Hall; onClose: () => void }) {
  const [date, setDate] = createSignal(props.hall.days[0]);
  const [slots, { refetch }] = createResource(
    () => ({ id: props.table.id, date: date() }),
    (q) => get<Slot[]>(`/slots?table=${q.id}&date=${q.date}`),
  );
  const [at, setAt] = createSignal<string | null>(null);
  const [hours, setHours] = createSignal(2);
  const [name, setName] = createSignal('');
  const [tel, setTel] = createSignal('+998 ');
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal('');
  const [done, setDone] = createSignal(false);
  // Ключ на одну попытку записи: нажали дважды или пропала связь — бронь всё равно одна
  let once = crypto.randomUUID();
  createEffect(on([() => props.table.id, date], () => (setAt(null), setError(''), setDone(false)), { defer: true }));

  const list = () => (slots.error ? [] : (slots.latest ?? []));
  const slot = () => list().find((s) => s.at === at());
  const length = () => Math.min(hours(), slot()?.hours ?? 1);
  // Цена часа — та, что действует в момент начала: так же считает касса
  const price = () => (at() ? priceAt(props.hall, props.table, at()!) : props.table.price);

  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    if (busy() || !slot()) return;
    setBusy(true);
    setError('');
    try {
      await post('/book', { tableId: props.table.id, date: date(), at: at(), hours: length(), name: name(), phone: tel() }, once);
      setDone(true);
      once = crypto.randomUUID();
    } catch (err) {
      setError((err as Error).message);
      if (err instanceof ApiError && err.code !== 'NO_LINK') once = crypto.randomUUID();
      if (err instanceof ApiError && err.code === 'TAKEN') {
        setAt(null);
        void refetch();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Show
      when={!done()}
      fallback={
        <div class="panel" role="status">
          <h2>Место за вами</h2>
          <p class="big">
            {props.table.name}, {dayName(date(), props.hall.days.indexOf(date())).toLowerCase()} в {time(at()!)}
          </p>
          <p>Приходите вовремя: если опоздаете, место могут отдать. Планы изменились — позвоните {phone(props.hall.phone)}.</p>
          <button type="button" class="btn" onClick={() => props.onClose()}>
            Хорошо
          </button>
        </div>
      }
    >
      <form class="panel" onSubmit={submit}>
        <div class="panel-head">
          <h2>{props.table.name}</h2>
          <button type="button" class="link" onClick={() => props.onClose()}>
            Закрыть
          </button>
        </div>
        <p>
          {props.table.zone}, {sum(props.table.price)} в час.{' '}
          {props.table.free ? 'Сейчас свободно — можно просто прийти.' : props.table.freeAt ? `Сейчас занято, освободится около ${time(props.table.freeAt)}.` : 'Сейчас занято.'}
        </p>

        <fieldset>
          <legend>День</legend>
          <div class="chips">
            <For each={props.hall.days}>
              {(d, i) => (
                <button type="button" class="chip" aria-pressed={date() === d} onClick={() => setDate(d)}>
                  {dayName(d, i())}
                </button>
              )}
            </For>
          </div>
        </fieldset>

        <fieldset>
          <legend>Во сколько придёте</legend>
          <Show when={!slots.error} fallback={<p class="error">Не удалось узнать свободное время. <button type="button" class="link" onClick={() => void refetch()}>Ещё раз</button></p>}>
            <Show when={list().length || slots.loading} fallback={<p>На этот день всё занято. Выберите другой день или другой шар.</p>}>
              <div class="chips times" classList={{ loading: slots.loading }}>
                <For each={list()}>
                  {(s) => (
                    <button type="button" class="chip" aria-pressed={at() === s.at} onClick={() => setAt(s.at)}>
                      {time(s.at)}
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </Show>
        </fieldset>

        <Show when={slot()}>
          {(s) => (
            <>
              <fieldset>
                <legend>На сколько часов</legend>
                <div class="chips">
                  <For each={Array.from({ length: s().hours }, (_, i) => i + 1)}>
                    {(h) => (
                      <button type="button" class="chip" aria-pressed={length() === h} onClick={() => setHours(h)}>
                        {h}
                      </button>
                    )}
                  </For>
                </div>
              </fieldset>
              <div class="fields">
                <label>
                  Как вас зовут
                  <input value={name()} onInput={(e) => setName(e.currentTarget.value)} autocomplete="given-name" maxLength={60} required minLength={2} />
                </label>
                <label>
                  Телефон
                  <input value={tel()} onInput={(e) => setTel(e.currentTarget.value)} type="tel" inputmode="tel" autocomplete="tel" maxLength={20} required />
                </label>
              </div>
              <Show when={error()}>
                <p class="error" role="alert">
                  {error()}
                </p>
              </Show>
              <button type="submit" class="btn" disabled={busy()}>
                {busy() ? 'Записываем…' : `Забронировать на ${time(at()!)}`}
              </button>
              <p class="small">Платить заранее не нужно. {length()} {plural(length(), 'час', 'часа', 'часов')} — примерно {sum(price() * length())}.</p>
            </>
          )}
        </Show>
        <Show when={error() && !slot()}>
          <p class="error" role="alert">
            {error()}
          </p>
        </Show>
      </form>
    </Show>
  );
}

function Prices(props: { hall: Hall }) {
  const zones = () => {
    const by = new Map<string, HallTable[]>();
    for (const t of props.hall.tables) by.set(t.zone, [...(by.get(t.zone) ?? []), t]);
    return [...by].map(([zone, list]) => ({
      zone,
      list,
      price: Math.min(...list.map((t) => t.price)),
      extra: [
        ...props.hall.rates.filter((r) => !r.zone || r.zone === zone).map((r) => ({ name: `${r.from}–${r.to}, ${maskName(r.days)}`, price: `${sum(r.price)} в час` })),
        ...props.hall.packages.filter((p) => !p.zone || p.zone === zone).map((p) => ({ name: p.name, price: sum(p.price) })),
      ],
    }));
  };
  return (
    <section class="prices" id="prices">
      <h2>Цены</h2>
      <div class="price-grid">
        <For each={zones()}>
          {(z) => (
            <div class="price">
              <h3>{z.zone}</h3>
              <p class="price-main">
                {sum(z.price)} <span>за час стола, не с человека</span>
              </p>
              <Show when={z.extra.length}>
                <dl>
                  <For each={z.extra}>
                    {(x) => (
                      <div>
                        <dt>{x.name}</dt>
                        <dd>{x.price}</dd>
                      </div>
                    )}
                  </For>
                </dl>
              </Show>
            </div>
          )}
        </For>
      </div>
      <Show when={props.hall.bar.length}>
        <h2>Бар</h2>
        <dl class="bar">
          <For each={props.hall.bar}>
            {(b) => (
              <div>
                <dt>{b.name}</dt>
                <dd>{sum(b.price)}</dd>
              </div>
            )}
          </For>
        </dl>
      </Show>
    </section>
  );
}

/** Сайт для гостей: какие столы свободны, бронь и цены */
export default function Guest() {
  const [hall, setHall] = createSignal<Hall | null>(null);
  const [lost, setLost] = createSignal('');
  const [picked, setPicked] = createSignal<number | null>(null);
  let panel: HTMLDivElement | undefined;
  const load = () => get<Hall>('/hall').then((h) => (setHall(h), setLost('')), (e: Error) => setLost(e.message));
  void load();
  const timer = setInterval(() => !document.hidden && void load(), 8_000);
  onCleanup(() => clearInterval(timer));

  const table = () => hall()?.tables.find((t) => t.id === picked()) ?? null;
  const free = () => hall()!.tables.filter((t) => t.free).length;
  const soon = () =>
    hall()!
      .tables.map((t) => t.freeAt)
      .filter((x): x is string => !!x)
      .sort()[0];
  const balls = (): RackBall[] =>
    hall()!.tables.map((t) => ({ id: t.id, no: t.no, gone: !t.free, label: `${t.name}, ${t.free ? 'свободно' : 'занято'}`, under: t.free ? undefined : t.freeAt ? `до ${time(t.freeAt)}` : 'играют' }));
  const pick = (id: number) => {
    setPicked(id);
    // На телефоне бронь открывается под шарами
    if (matchMedia('(max-width: 899px)').matches) requestAnimationFrame(() => panel?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }));
  };

  return (
    <div class="page">
      <header class="top">
        <a href="/" class="name">
          Луза
        </a>
        <span class="kind">бильярд и приставки</span>
        <Show when={hall()}>
          {(h) => (
            <a class="call" href={`tel:${h().phone}`}>
              {phone(h().phone)}
            </a>
          )}
        </Show>
      </header>
      <Show when={hall()} fallback={<Cloth class="hero"><p class="wait">{lost() || 'Смотрим, что свободно…'}</p></Cloth>}>
        {(h) => (
          <>
            <Cloth class="hero">
              <div class="side" ref={panel}>
                <Show
                  when={table()}
                  fallback={
                    <div class="hello">
                      <Show
                        when={free() > 0}
                        fallback={
                          <>
                            <h1>Все столы заняты</h1>
                            <p>{soon() ? `Ближайший освободится около ${time(soon())}. ` : ''}Нажмите на номер — запишем на удобное время.</p>
                          </>
                        }
                      >
                        <h1>
                          {plural(free(), 'Свободен', 'Свободно', 'Свободно')} {free()} {plural(free(), 'стол', 'стола', 'столов')}
                        </h1>
                        <p>Каждый шар — это стол. Нажмите на свой, чтобы забронировать. Пустая луза — стол занят.</p>
                      </Show>
                      <p class="hours">
                        Сегодня с {h().open} до {h().close}
                      </p>
                    </div>
                  }
                >
                  {(t) => <Booking table={t()} hall={h()} onClose={() => setPicked(null)} />}
                </Show>
              </div>
              <Rack balls={balls()} picked={picked()} onPick={pick} />
            </Cloth>
            <Show when={lost()}>
              <p class="stale" role="status">
                {lost()}. Столы показаны, как были до обрыва.
              </p>
            </Show>
            <Prices hall={h()} />
            <footer>
              <p>
                {h().address}. Открыто с {h().open} до {h().close} каждый день.
              </p>
              <p class="small">
                <a href="/smena">Вход для сотрудников</a> · Учёт и касса — Tillo
              </p>
            </footer>
          </>
        )}
      </Show>
    </div>
  );
}
