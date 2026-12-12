import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode } from 'react';
import { api } from './api';
import { useAuth } from './auth';
import { usePolling } from './hooks';
import { screens } from './screens';
import { beep } from './beep';

export { beep, unlockAudio } from './beep';
import type { ModuleKey, Summary } from './types';

interface SummaryState {
  summary: Summary | null;
  refresh: () => Promise<void>;
  updatedAt: number | null;
}

const SummaryContext = createContext<SummaryState | null>(null);

/**
 * Сводка клуба для шапки и бейджей. С точками — раз в 10 секунд: «время вышло» должно
 * прозвучать сразу. Без точек срочного нет — раз в 30 секунд. После своих действий
 * сводка обновляется сразу, на скрытой вкладке опрос на паузе.
 */
export function SummaryProvider({ children }: { children: ReactNode }) {
  const { hasModule } = useAuth();
  const polled = usePolling(() => api<Summary>('/api/summary'), screens().some((s) => s.fastSummary && hasModule(s.module as ModuleKey)) ? 10000 : 30000);
  return (
    <SummaryContext.Provider value={{ summary: polled.data, refresh: polled.refresh, updatedAt: polled.updatedAt }}>
      {children}
    </SummaryContext.Provider>
  );
}

export function useSummary(): SummaryState {
  const ctx = useContext(SummaryContext);
  if (!ctx) throw new Error('useSummary must be used within SummaryProvider');
  return ctx;
}

const noRefresh = async () => {};
/** Обновить сводку, если она есть: на страницах без входа и без шапки (меню по QR) сводки нет — тогда ничего */
export function useSummaryRefreshIfAny(): () => Promise<void> {
  return useContext(SummaryContext)?.refresh ?? noRefresh;
}

/** Сводка, если она есть (страницы без входа — без неё) */
export function useSummaryIfAny(): Summary | null {
  return useContext(SummaryContext)?.summary ?? null;
}

/* ---------- Обновление текущего раздела (pull-to-refresh, кнопка в шапке) ---------- */

type RefreshFn = () => Promise<unknown> | void;
const RefreshContext = createContext<{ register: (fn: RefreshFn | null) => void; run: () => Promise<void> } | null>(null);

export function PageRefreshProvider({ children }: { children: ReactNode }) {
  const fnRef = useRef<RefreshFn | null>(null);
  const register = useCallback((fn: RefreshFn | null) => {
    fnRef.current = fn;
  }, []);
  const run = useCallback(async () => {
    await fnRef.current?.();
  }, []);
  return <RefreshContext.Provider value={{ register, run }}>{children}</RefreshContext.Provider>;
}

/** Страница сообщает, как себя обновить (жест «потянуть вниз») */
export function usePageRefresh(fn: RefreshFn) {
  const ctx = useContext(RefreshContext);
  const { refresh } = useSummary();
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    ctx?.register(async () => {
      await Promise.all([ref.current(), refresh()]);
    });
    return () => ctx?.register(null);
  }, [ctx, refresh]);
}

/**
 * Место для функции обновления раздела — для страниц на Solid (solid/island.tsx): они регистрируют её сами,
 * когда смонтированы, а оболочка React вызывает её так же, как у страниц на React (вместе со сводкой).
 */
export function usePageRefreshRegister(): (fn: RefreshFn | null) => void {
  return useContext(RefreshContext)?.register ?? (() => {});
}

export function usePageRefreshRunner() {
  return useContext(RefreshContext)?.run ?? (async () => {});
}

/* ---------- Сигнал «время вышло»: один раз на сессию ---------- */

/** О какой сессии уже предупредили — помним и после перезагрузки, чтобы сигнал не повторялся при каждом открытии */
const ALERTED_KEY = 'tillo:time-up-alerted';
const alerted = new Set<number>(
  (() => {
    try {
      return JSON.parse(localStorage.getItem(ALERTED_KEY) ?? '[]') as number[];
    } catch {
      return [];
    }
  })(),
);

export function signalTimeUp(sessionId: number, stationName: string, notify: (text: string) => void): void {
  if (alerted.has(sessionId)) return;
  alerted.add(sessionId);
  try {
    localStorage.setItem(ALERTED_KEY, JSON.stringify([...alerted].slice(-200)));
  } catch {
    /* хранилище недоступно — помним до перезагрузки */
  }
  beep();
  navigator.vibrate?.([250, 120, 250, 120, 250]);
  notify(`Время вышло: ${stationName}`);
}
