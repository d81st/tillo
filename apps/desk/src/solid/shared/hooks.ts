import { createEffect, createRoot, createSignal, getOwner, on, onCleanup, untrack, type Accessor } from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
import { QueryObserver, type QueryObserverOptions, type QueryObserverResult } from '@tanstack/query-core';
import { queryClient } from './query';
import { errorMessage } from '../../shared/api';
import { liveConnected, onLive, watchEveryChange } from './live';
import { onSecond, serverNow } from '../../shared/clock';

/**
 * Общие «хуки» для страниц на Solid — один набор на все страницы.
 * Загрузка данных собрана здесь (createLiveQuery), а не в createResource: при переходе на Solid 2 меняется только этот файл.
 * Внутри — кэш TanStack Query (./query.ts); страницы Query напрямую не трогают.
 */

export interface LiveQuery<T> {
  /** Данные — хранилище Solid: после перечитывания меняются только изменившиеся поля и строки */
  data: Accessor<T | null>;
  error: Accessor<string>;
  loading: Accessor<boolean>;
  updatedAt: Accessor<number | null>;
  /** Сменили период, фильтр или день, а ответа ещё нет: на экране пока прежние данные — обернуть место в Busy (глава 73) */
  changing: Accessor<boolean>;
  refresh: () => Promise<void>;
  setData: (d: T) => void;
}

let instances = 0;

/** Копия данных для хранилища экрана (structuredClone; то, что не копируется, — как есть) */
function copyOf<T>(d: T): T {
  try {
    return structuredClone(d);
  } catch {
    return d;
  }
}

export interface LiveQueryOptions<T, S> {
  /** От чего зависит запрос (фильтр, поиск, страница): изменился — данные грузятся заново */
  source?: Accessor<S>;
  fetch: (s: S) => Promise<T>;
  /**
   * Темы живых данных (адрес модуля без /api/ — «sales», «sessions»; «audit» — журнал действий): сервер сообщил
   * о переменах — данные перечитываются сразу, без опроса
   */
  topics?: string[];
  /** Опрос, пока канала живых данных нет (или тем нет): мс; 0 — без опроса */
  pollMs?: number;
  /**
   * Перечитывать и при живом канале, мс: для того, что меняется без запросов к серверу (устройство «на связи»
   * или пропало). 0 — только по событиям
   */
  refreshMs?: number;
  /** Ключ строк в массивах для слияния (по умолчанию id): строка с тем же ключом остаётся тем же объектом */
  key?: string;
  /**
   * Ключ общего кэша (TanStack Query): одинаковый у всех экранов, которые читают одни и те же данные, — запрос один,
   * а вернувшись в раздел, экран сразу видит данные из кэша. К ключу добавляется источник (source). Без ключа данные
   * держит только этот экран
   */
  queryKey?: readonly unknown[];
}

/** Данные с общим ключом свежее этого не перечитываются при открытии раздела: их только что загрузил маршрут заранее */
const FRESH_MS = 5_000;

/**
 * Но «свежие» — только если за это время ничего не поменялось. Раздел закрыт — перемену по его темам никто не слушает, и открытый через
 * секунду он показал бы стол свободным, хотя за ним уже играют. Перемена помечает устаревшим и то, чего сейчас нет на экране: при
 * открытии оно перечитается (учебник, глава 69).
 */
watchEveryChange((topics) => {
  void queryClient.invalidateQueries({
    refetchType: 'none',
    predicate: (q) => {
      const mine = q.meta?.topics as string[] | undefined;
      return !!mine && !q.isActive() && (topics === null || mine.some((t) => topics.includes(t)));
    },
  });
});

/**
 * Запрос раздела с общим ключом — одно описание и для страницы (`createLiveQuery(описание)`), и для маршрута, который
 * загружает данные заранее (`prefetch` в описании экрана, app/root.solid.tsx): при наведении на ссылку и при переходе.
 * first — источник, с которым страница открывается (у поиска — пустая строка); без него — источник по умолчанию.
 */
export type LiveData<T, S = true> = Omit<LiveQueryOptions<T, S>, 'source' | 'queryKey'> & { queryKey: readonly unknown[]; first?: S };
export const liveData = <T, S = true>(d: LiveData<T, S>) => d;

/** Что нужно маршруту из описания запроса — подходит любое `LiveData<T, S>` */
export interface Prefetchable {
  queryKey: readonly unknown[];
  topics?: string[];
  fetch: (s: never) => Promise<unknown>;
  first?: unknown;
}

/** Загрузить заранее в общий кэш: страница потом присоединится к идущему запросу или сразу возьмёт готовые данные */
export function prefetchLive(d: Prefetchable): void {
  const s = 'first' in d ? d.first : true;
  void queryClient.prefetchQuery({ queryKey: [...d.queryKey, s], queryFn: () => (d.fetch as (s: unknown) => Promise<unknown>)(s), staleTime: FRESH_MS, gcTime: 5 * 60_000, meta: { topics: d.topics } });
}

/**
 * Данные экрана: загрузка, затем — живые обновления по темам, а пока канала нет — опрос (pollMs).
 *
 * Новые данные сливаются с прежними (reconcile по ключу): строка, которая не изменилась, остаётся тем же объектом,
 * и Solid не трогает её на странице — фокус, раскрытые строки, выделение и прокрутка остаются на месте; новая
 * строка просто вставляется. Перемены во время запроса не теряются: после ответа запрос повторяется.
 * Ответ на устаревший запрос (сменился фильтр) отбрасывается. Скрытая вкладка не опрашивает и не перечитывает —
 * при возврате перечитывает, если пропустила перемены.
 */
export function createLiveQuery<T, S = true>(opts: LiveQueryOptions<T, S>): LiveQuery<T> {
  const source = opts.source ?? ((() => true) as unknown as Accessor<S>);
  const [store, setStore] = createStore<{ value: T | null }>({ value: null });
  const [error, setError] = createSignal('');
  const [loading, setLoading] = createSignal(true);
  const [updatedAt, setUpdatedAt] = createSignal<number | null>(null);
  const [changing, setChanging] = createSignal(false);
  const key = opts.key ?? 'id';
  const own = ++instances;

  // В хранилище экрана — копия: reconcile меняет объекты на месте, а данные кэша общие для экранов с одним ключом
  const put = (d: T) => setStore('value', reconcile(copyOf(d), { key, merge: true }) as never);

  const optionsFor = (s: S): QueryObserverOptions<T, Error> => ({
    queryKey: opts.queryKey ? [...opts.queryKey, s] : ['live', own, s],
    queryFn: () => opts.fetch(s),
    meta: { topics: opts.topics },
    // Без общего ключа данные нужны только этому экрану: ушёл — запись в кэше не держим
    gcTime: opts.queryKey ? 5 * 60_000 : 0,
    // Только что загруженное маршрутом заранее не перечитываем второй раз; живые темы и опрос — как обычно
    staleTime: opts.queryKey ? FRESH_MS : 0,
  });
  let current = untrack(source);
  const observer = new QueryObserver<T, Error>(queryClient, optionsFor(current));

  // Каждый ответ и setData — новый объект (structuralSharing выключен): по нему видно, что данные новые
  let seen: T | undefined;
  let wasFetching = false;
  let again = false;
  const apply = (r: QueryObserverResult<T, Error>) => {
    if (r.data !== undefined && r.data !== seen) {
      seen = r.data;
      put(r.data);
      setUpdatedAt(r.dataUpdatedAt);
    }
    if (!r.isFetching) {
      setError(r.error ? errorMessage(r.error) : '');
      // Загрузка — пока для нынешнего источника нет ни данных, ни ответа (прежние данные остаются на экране)
      setLoading(r.status === 'pending');
      // Новый период не загрузился: прежние числа под его заголовком — неправда, лучше пусто и ошибка
      if (changing() && r.status === 'error' && r.data === undefined) setStore('value', null);
    }
    if (r.status !== 'pending') setChanging(false);
    // Перемена пришла во время запроса — после него ещё раз
    if (wasFetching && !r.isFetching && again) {
      again = false;
      void refresh();
    }
    wasFetching = r.isFetching;
  };

  /** Перечитать; если запрос уже идёт — ещё раз после него (перемена могла прийти после его начала) */
  const refresh = async (): Promise<void> => {
    if (observer.getCurrentResult().isFetching) again = true;
    await observer.refetch({ cancelRefetch: false });
  };

  onCleanup(observer.subscribe(apply));

  createEffect(
    on(
      source,
      (s) => {
        current = s;
        // Новый источник — свой запрос; ответ на прежний к экрану уже не придёт
        again = false;
        observer.setOptions(optionsFor(s));
        setChanging(store.value !== null && observer.getCurrentResult().status === 'pending');
      },
      { defer: true },
    ),
  );

  const hidden = () => document.visibilityState === 'hidden';
  let missed = false;
  const topics = opts.topics ?? [];
  if (topics.length) {
    onCleanup(
      onLive(topics, () => {
        if (hidden()) missed = true;
        else void refresh();
      }),
    );
  }

  let timer: ReturnType<typeof setInterval> | null = null;
  let timerMs = 0;
  // Пока канал есть — refreshMs (обычно 0), без канала — опрос pollMs; скрытая вкладка и без сети — ничего
  const period = () => (hidden() || !navigator.onLine ? 0 : topics.length && liveConnected() ? (opts.refreshMs ?? 0) : (opts.pollMs ?? 0));
  const sync = () => {
    const ms = period();
    if (ms === timerMs) return;
    if (timer) clearInterval(timer);
    timer = ms ? setInterval(() => void refresh(), ms) : null;
    timerMs = ms;
  };
  // Канал открылся — опрос не нужен; оборвался — опрос до восстановления
  createEffect(on(liveConnected, sync));
  const onVisibility = () => {
    if (!hidden() && (missed || period())) {
      missed = false;
      void refresh();
    }
    sync();
  };
  const onOnline = () => {
    if (period()) void refresh();
    sync();
  };
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', sync);
  onCleanup(() => {
    if (timer) clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', sync);
  });

  return { data: () => store.value, error, loading, updatedAt, changing, refresh, setData: (d) => queryClient.setQueryData(optionsFor(current).queryKey, d) };
}

/**
 * Один живой запрос на несколько частей экрана (точки зала на пульте: доска, «Требует внимания», игры за день).
 * Первая часть, которая попросила данные, запускает запрос, остальные берут те же данные;
 * когда уходит последняя — запрос останавливается. Без опроса на каждую часть и без лишних запросов на событие.
 */
export function sharedLiveQuery<T>(opts: Omit<LiveQueryOptions<T, true>, 'source'>): () => LiveQuery<T> {
  let q: LiveQuery<T> | null = null;
  let dispose: (() => void) | null = null;
  let users = 0;
  return () => {
    if (!q) createRoot((d) => ((dispose = d), (q = createLiveQuery(opts))));
    users++;
    if (getOwner())
      onCleanup(() => {
        if (--users === 0) {
          dispose?.();
          q = null;
          dispose = null;
        }
      });
    return q!;
  };
}

/** Значение с задержкой (поиск, фильтры), как useDebounced */
export function createDebounced<T>(value: Accessor<T>, ms = 300): Accessor<T> {
  const [v, setV] = createSignal<T>(value());
  createEffect(
    on(
      value,
      (x) => {
        const t = setTimeout(() => setV(() => x), ms);
        onCleanup(() => clearTimeout(t));
      },
      { defer: true },
    ),
  );
  return v;
}

/** Совпадает ли медиазапрос — и следит за изменением (поворот экрана, ширина окна), как useMediaQuery */
export function createMediaQuery(query: string): Accessor<boolean> {
  const m = window.matchMedia(query);
  const [match, setMatch] = createSignal(m.matches);
  const update = () => setMatch(m.matches);
  m.addEventListener('change', update);
  onCleanup(() => m.removeEventListener('change', update));
  return match;
}

/** Состояние, сохраняемое в localStorage (вкладка, фильтр), как useStoredState */
export function createStoredSignal<T>(key: string, initial: T): [Accessor<T>, (v: T) => void] {
  let first = initial;
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null) first = JSON.parse(raw) as T;
  } catch {
    /* нет хранилища — живём без запоминания */
  }
  const [v, setV] = createSignal<T>(first);
  return [
    v,
    (nv: T) => {
      setV(() => nv);
      try {
        localStorage.setItem(key, JSON.stringify(nv));
      } catch {
        /* нет хранилища */
      }
    },
  ];
}

/**
 * Текущее время по часам сервера (как useNow): меняется, когда сменился отрезок в intervalMs (секунда, 15 секунд…).
 * Тикает от общих часов приложения (shared/clock.ts) — на скрытой вкладке стоит.
 */
export function createNow(intervalMs = 1000): Accessor<number> {
  const [now, setNow] = createSignal(serverNow());
  let bucket = Math.floor(serverNow() / intervalMs);
  const off = onSecond(() => {
    const t = serverNow();
    const b = Math.floor(t / intervalMs);
    if (b !== bucket) {
      bucket = b;
      setNow(t);
    }
  });
  onCleanup(off);
  return now;
}

/**
 * Сканер штрихкодов «как клавиатура» (USB / Bluetooth): печатает код очень быстро и жмёт
 * Enter. Ловим такой ввод, когда фокус не в поле ввода: символы с паузой меньше 50 мс, от 6 знаков. Обычный набор
 * с клавиатуры (медленнее) не срабатывает. enabled — живое: права сменились — сканер включается и выключается сам.
 */
export function createBarcodeWedge(onScan: (code: string) => void, enabled: Accessor<boolean> = () => true): void {
  let buf = '';
  let last = 0;
  const onKey = (e: KeyboardEvent) => {
    if (!enabled()) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    const now = Date.now();
    if (now - last > 50) buf = '';
    last = now;
    if (e.key === 'Enter') {
      if (buf.length >= 6) {
        e.preventDefault();
        onScan(buf);
      }
      buf = '';
      return;
    }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) buf += e.key;
  };
  window.addEventListener('keydown', onKey);
  onCleanup(() => window.removeEventListener('keydown', onKey));
}
