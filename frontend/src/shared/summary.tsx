import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode } from 'react';
import { api } from './api';
import { useAuth } from './auth';
import { usePolling } from './hooks';
import { screens } from './screens';
import { MONEY_TOPICS } from './live.topics';

/** Что меняет сводку: деньги, смена, долги, клиенты, точки и брони, остатки (на исходе) */
const SUMMARY_TOPICS = [...MONEY_TOPICS, 'customers', 'stations', 'settings'];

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
  // Живые данные: продажа, оплата, смена, долг, бронь на другом устройстве — сводка (шапка, значки меню, плитки пульта)
  // обновляется сразу; опрос остаётся для того, что наступает по часам («время вышло», «бронь опаздывает»)
  const refresh = useRef(polled.refresh);
  refresh.current = polled.refresh;
  useEffect(() => {
    // Канал живых данных — в отдельном файле (вместе с Solid): основной файл сайта не тяжелеет
    let off: (() => void) | null = null;
    let gone = false;
    void import('../solid/shared/live').then((m) => {
      if (!gone) off = m.onLive(SUMMARY_TOPICS, () => void refresh.current());
    });
    return () => {
      gone = true;
      off?.();
    };
  }, []);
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

/* Сигнал «время вышло» — без разметки, общий для React и Solid: shared/timeup.ts */
export { signalTimeUp } from './timeup';
