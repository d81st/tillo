import { createEffect, createSignal, on, onCleanup, type Accessor } from 'solid-js';
import { errorMessage } from '../../shared/api';

/**
 * Общие «хуки» для страниц на Solid — те же правила, что у shared/hooks.ts на React.
 * Загрузка данных собрана здесь (createPolling), а не в createResource: при переходе на Solid 2 меняется только этот файл.
 */

export interface Polled<T> {
  data: Accessor<T | null>;
  error: Accessor<string>;
  loading: Accessor<boolean>;
  updatedAt: Accessor<number | null>;
  refresh: () => Promise<void>;
  setData: (d: T) => void;
}

/**
 * Загрузка + автоопрос, как usePolling. Источник (source) — то, от чего зависит запрос (фильтр, поиск, страница):
 * когда он меняется, данные грузятся заново. Опрос стоит на скрытой вкладке и возобновляется при возврате
 * и при появлении сети. intervalMs = 0 — без опроса. Ответ на устаревший запрос отбрасывается.
 */
export function createPolling<T, S = true>(source: Accessor<S>, fetcher: (s: S) => Promise<T>, intervalMs = 0): Polled<T> {
  const [data, setData] = createSignal<T | null>(null);
  const [error, setError] = createSignal('');
  const [loading, setLoading] = createSignal(true);
  const [updatedAt, setUpdatedAt] = createSignal<number | null>(null);
  let seq = 0;
  let current = source();

  const refresh = async () => {
    const my = ++seq;
    try {
      const d = await fetcher(current);
      if (my !== seq) return;
      setData(() => d);
      setError('');
      setUpdatedAt(Date.now());
    } catch (err) {
      if (my !== seq) return;
      setError(errorMessage(err));
    } finally {
      if (my === seq) setLoading(false);
    }
  };

  createEffect(
    on(source, (s) => {
      current = s;
      setLoading(true);
      void refresh();
    }),
  );

  if (intervalMs) {
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer || document.visibilityState === 'hidden') return;
      timer = setInterval(() => void refresh(), intervalMs);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') stop();
      else {
        void refresh();
        start();
      }
    };
    const onOnline = () => {
      void refresh();
      start();
    };
    start();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', stop);
    onCleanup(() => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', stop);
    });
  }

  return { data, error, loading, updatedAt, refresh, setData: (d) => setData(() => d) };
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
