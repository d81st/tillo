import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from './api';

import { serverNow } from './clock';

export { serverNow, setServerNow } from './clock';

/**
 * Общие часы для всех таймеров: один отсчёт на всё приложение, тик ровно на смене секунды.
 * В режиме энергосбережения браузер может придерживать setTimeout — тогда тики идут
 * от requestAnimationFrame; при возврате на вкладку / разблокировке экрана — сразу свежее время.
 */
const tickers = new Set<() => void>();
let tickTimer: ReturnType<typeof setTimeout> | undefined;
/** Время сервера на последнем тике */
let lastTick = 0;
let rafMode = false;
let rafId = 0;

function tick() {
  lastTick = serverNow();
  tickers.forEach((fn) => fn());
}

function schedule() {
  clearTimeout(tickTimer);
  if (!tickers.size) return;
  // До начала следующей секунды по часам сервера (+15 мс, чтобы точно попасть после смены)
  const wait = 1000 - (serverNow() % 1000) + 15;
  const planned = Date.now() + wait;
  tickTimer = setTimeout(() => {
    // Таймер пришёл с опозданием больше секунды — браузер экономит батарею: подстраховываемся кадрами
    if (Date.now() - planned > 1000 && !rafMode) {
      rafMode = true;
      rafLoop();
    }
    tick();
    schedule();
  }, wait);
}

function rafLoop() {
  cancelAnimationFrame(rafId);
  if (!rafMode || !tickers.size || typeof requestAnimationFrame === 'undefined') return;
  rafId = requestAnimationFrame(() => {
    if (Math.floor(serverNow() / 1000) !== Math.floor(lastTick / 1000)) tick();
    rafLoop();
  });
}

function wake() {
  if (document.visibilityState === 'hidden') return;
  tick();
  schedule();
  rafLoop();
}

function subscribe(fn: () => void) {
  tickers.add(fn);
  if (tickers.size === 1) {
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
    window.addEventListener('pageshow', wake);
    schedule();
    rafLoop();
  }
  return () => {
    tickers.delete(fn);
    if (!tickers.size) {
      clearTimeout(tickTimer);
      cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('focus', wake);
      window.removeEventListener('pageshow', wake);
    }
  };
}

/** Текущее время (по серверу); перерисовка, когда меняется отрезок в intervalMs (секунда, 15 секунд…) */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    let bucket = Math.floor(serverNow() / intervalMs);
    const update = () => {
      const t = serverNow();
      const b = Math.floor(t / intervalMs);
      if (b !== bucket) {
        bucket = b;
        setNow(t);
      }
    };
    update();
    return subscribe(update);
  }, [intervalMs]);
  return now;
}

export function useOnline(): boolean {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

export interface Polled<T> {
  data: T | null;
  error: string;
  loading: boolean;
  updatedAt: number | null;
  refresh: () => Promise<void>;
  setData: (d: T) => void;
}

/**
 * Загрузка + автоопрос. Опрос останавливается на скрытой вкладке и возобновляется
 * при возврате и при появлении сети. intervalMs = 0 — без опроса.
 */
export function usePolling<T>(fetcher: () => Promise<T>, intervalMs: number, deps: unknown[] = []): Polled<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const seq = useRef(0);

  const refresh = useCallback(async () => {
    const my = ++seq.current;
    try {
      const d = await fetcherRef.current();
      if (my !== seq.current) return;
      setData(d);
      setError('');
      setUpdatedAt(Date.now());
    } catch (err) {
      if (my !== seq.current) return;
      setError(errorMessage(err));
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    if (!intervalMs) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer || document.visibilityState === 'hidden') return;
      timer = setInterval(() => refresh(), intervalMs);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') stop();
      else {
        refresh();
        start();
      }
    };
    const onOnline = () => {
      refresh();
      start();
    };
    start();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', stop);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', stop);
    };
  }, [intervalMs, refresh]);

  return { data, error, loading, updatedAt, refresh, setData };
}

/** Дебаунс значения (поиск, фильтры) */
export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Состояние, сохраняемое в localStorage (удобства одного пользователя: вкладка, фильтр) */
export function useStoredState<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  const set = useCallback(
    (nv: T) => {
      setV(nv);
      try {
        localStorage.setItem(key, JSON.stringify(nv));
      } catch {
        /* нет хранилища — живём без запоминания */
      }
    },
    [key],
  );
  return [v, set];
}

/** Совпадает ли медиазапрос — и следит за изменением (поворот экрана, ширина окна) */
export function useMediaQuery(query: string): boolean {
  const [match, setMatch] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setMatch(m.matches);
    on();
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, [query]);
  return match;
}

/**
 * Сканер штрихкодов «как клавиатура» (USB / Bluetooth): печатает код очень быстро и жмёт Enter.
 * Ловим такой ввод, когда фокус не в поле ввода: символы с паузой меньше 50 мс, от 6 знаков.
 * Обычный набор с клавиатуры (медленнее) не срабатывает.
 */
export function useBarcodeWedge(onScan: (code: string) => void, enabled = true): void {
  const ref = useRef(onScan);
  ref.current = onScan;
  useEffect(() => {
    if (!enabled) return;
    let buf = '';
    let last = 0;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const now = Date.now();
      if (now - last > 50) buf = '';
      last = now;
      if (e.key === 'Enter') {
        if (buf.length >= 6) {
          e.preventDefault();
          ref.current(buf);
        }
        buf = '';
        return;
      }
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) buf += e.key;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled]);
}
