import { useSyncExternalStore } from 'react';
import { errorMessage } from './api';

export interface Live<T> {
  data: T | null;
  error: string;
  updatedAt: number | null;
  refresh: () => Promise<void>;
}

/**
 * Общий опрос сервера для нескольких частей экрана: зал клуба на пульте рисуют табло, плитка, «Требует внимания»
 * и «Игры за день» — запрос один на всех. Опрос идёт, пока хоть одна часть на экране; ушли все — данные забываются
 * (другой бизнес после переключения не увидит чужих столов). В скрытой вкладке не опрашивает.
 */
export function liveQuery<T>(load: () => Promise<T>, intervalMs: number): () => Live<T> {
  const subs = new Set<() => void>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let inflight: Promise<void> | null = null;
  let seq = 0;
  let snap: Live<T>;

  const emit = (patch: Partial<Live<T>>) => {
    snap = { ...snap, ...patch };
    subs.forEach((f) => f());
  };
  const refresh = (): Promise<void> => {
    if (inflight) return inflight;
    const my = seq;
    const p = load()
      .then(
        (data) => {
          if (my === seq) emit({ data, error: '', updatedAt: Date.now() });
        },
        (e) => {
          if (my === seq) emit({ error: errorMessage(e) });
        },
      )
      .finally(() => {
        inflight = null;
      });
    inflight = p;
    return p;
  };
  snap = { data: null, error: '', updatedAt: null, refresh };

  const start = () => {
    if (timer || document.visibilityState === 'hidden') return;
    timer = setInterval(refresh, intervalMs);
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

  const subscribe = (f: () => void) => {
    subs.add(f);
    if (subs.size === 1) {
      refresh();
      start();
      document.addEventListener('visibilitychange', onVisibility);
    }
    return () => {
      subs.delete(f);
      if (subs.size === 0) {
        stop();
        document.removeEventListener('visibilitychange', onVisibility);
        seq++;
        snap = { data: null, error: '', updatedAt: null, refresh };
      }
    };
  };
  return () => useSyncExternalStore(subscribe, () => snap);
}
