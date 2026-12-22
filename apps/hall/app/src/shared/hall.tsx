import { createContext, createSignal, onCleanup, useContext, type Accessor, type ParentProps } from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
import { soundPrefs } from '../features/alerts/sound';
import { get } from './api';
import { setClubTz } from './format';
import type { HallData, PcView, SessionView, StaffView } from './types';

/**
 * Состояние зала на экране: раз в две секунды касса спрашивает сервер, между ответами время досчитывается на месте —
 * по часам сервера, а не компьютера (у кассира они могут быть сбиты).
 * Ответ сервера кладётся в хранилище через reconcile: меняются только те плитки и строки, чьи данные поменялись,
 * а не весь экран.
 */

const POLL_MS = 2000;
/** Сколько компьютер может показывать не то, что в кассе, пока команда ещё в пути */
const MISMATCH_AFTER_MS = 6000;

interface HallState {
  /** Последний ответ сервера; null — ещё не пришёл */
  data: Accessor<HallData | null>;
  /** Сервер зала не отвечает */
  offline: Accessor<boolean>;
  /** Компьютеры, которые показывают не то, что в кассе (заблокирован при идущем времени и наоборот) */
  mismatch: Accessor<ReadonlySet<number>>;
  me: StaffView;
  refresh: () => Promise<void>;
  /** Часы сервера на эту секунду */
  serverNow: () => number;
}

const Ctx = createContext<HallState>();

const NO_RIGHTS = { revenue: false, payout: false, free: false, fine: false, credit: false, collect: false };

export function useHall(): HallState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useHall вне HallProvider');
  return v;
}

/** Права этого сотрудника: из последнего ответа кассы, пока нет — из входа */
export function useRights(): Accessor<{ revenue: boolean; payout: boolean; free: boolean; fine: boolean; credit: boolean; collect: boolean }> {
  const { data, me } = useHall();
  return () => data()?.rights ?? me.rights ?? NO_RIGHTS;
}

const wantsLocked = (pc: PcView) => !(pc.session && pc.session.status === 'active');

export function HallProvider(props: ParentProps<{ me: StaffView }>) {
  const [store, setStore] = createStore<{ data: HallData | null }>({ data: null });
  const [offline, setOffline] = createSignal(false);
  const [mismatch, setMismatch] = createSignal<ReadonlySet<number>>(new Set());
  let clock = { server: Date.now(), local: performance.now() };
  const since = new Map<number, number>();
  let busy = false;

  const refresh = async () => {
    if (busy) return;
    busy = true;
    try {
      const next = await get<HallData>('/hall');
      clock = { server: next.now, local: performance.now() };
      setClubTz(next.tzOffsetMin);
      const bad = new Set<number>();
      for (const pc of next.pcs) {
        const differs = pc.online && !pc.service && !!pc.reported && pc.reported.locked !== wantsLocked(pc);
        if (!differs) since.delete(pc.id);
        else {
          const from = since.get(pc.id) ?? next.now;
          since.set(pc.id, from);
          if (next.now - from >= MISMATCH_AFTER_MS) bad.add(pc.id);
        }
      }
      setMismatch((cur) => (cur.size === bad.size && [...bad].every((id) => cur.has(id)) ? cur : bad));
      setStore('data', reconcile(next, { key: 'id', merge: true }));
      setOffline(false);
    } catch (err) {
      // Потерянный вход обрабатывается в api.ts; здесь — только «сервер не отвечает»
      if ((err as { code?: string }).code === 'NETWORK') setOffline(true);
    } finally {
      busy = false;
    }
  };

  void refresh();
  // Окно свёрнуто, а звук включён — спрашиваем дальше: сигнал нужен как раз тогда, когда на экран не смотрят
  const timer = setInterval(() => {
    if (document.visibilityState === 'visible' || soundPrefs().on) void refresh();
  }, POLL_MS);
  const onVisible = () => {
    if (document.visibilityState === 'visible') void refresh();
  };
  document.addEventListener('visibilitychange', onVisible);
  onCleanup(() => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisible);
  });

  const value: HallState = {
    data: () => store.data,
    offline,
    mismatch,
    me: props.me,
    refresh,
    serverNow: () => clock.server + (performance.now() - clock.local),
  };
  return <Ctx.Provider value={value}>{props.children}</Ctx.Provider>;
}

/** Часы для обратного отсчёта: значение меняется раз в ms миллисекунд, пока компонент на экране */
export function useTick(ms: number | (() => number) = 500): Accessor<number> {
  const [n, set] = createSignal(0);
  let timer: ReturnType<typeof setInterval> | undefined;
  let cur = -1;
  const start = (every: number) => {
    if (every === cur) return;
    cur = every;
    clearInterval(timer);
    timer = setInterval(() => set((x) => x + 1), every);
  };
  start(typeof ms === 'function' ? ms() : ms);
  // Частота может меняться (у компьютера началась сессия) — проверяем её на каждом тике раз в секунду
  const watch = typeof ms === 'function' ? setInterval(() => start(ms()), 1000) : undefined;
  onCleanup(() => {
    clearInterval(timer);
    clearInterval(watch);
  });
  return n;
}

/** Сколько осталось у сессии на часах сервера; null — без лимита */
export function remainingOf(s: SessionView, now: number): number | null {
  if (s.endsAt === null) return null;
  if (s.status === 'paused') return s.remainingMs;
  return Math.max(0, s.endsAt - now);
}

/** Зоны зала — в том порядке, как стоят компьютеры */
export function zonesOf(pcs: PcView[]): string[] {
  const seen: string[] = [];
  for (const pc of pcs) if (!seen.includes(pc.zone)) seen.push(pc.zone);
  return seen;
}
