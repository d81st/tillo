import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { get } from './api';
import { setClubTz } from './format';
import type { HallData, PcView, SessionView, StaffView } from './types';

/**
 * Состояние зала на экране: раз в две секунды касса спрашивает сервер, между ответами время
 * досчитывается на месте — по часам сервера, а не браузера (у кассира они могут быть сбиты).
 */

const POLL_MS = 2000;
/** Сколько компьютер может показывать не то, что в кассе, пока команда ещё в пути */
const MISMATCH_AFTER_MS = 6000;

interface HallState {
  data: HallData | null;
  /** Сервер зала не отвечает */
  offline: boolean;
  /** Компьютеры, которые показывают не то, что в кассе (заблокирован при идущем времени и наоборот) */
  mismatch: ReadonlySet<number>;
  me: StaffView;
  refresh: () => Promise<void>;
  /** Часы сервера на эту секунду */
  serverNow: () => number;
}

const Ctx = createContext<HallState | null>(null);

const NO_RIGHTS = { revenue: false, payout: false, free: false, fine: false, credit: false, collect: false };

/** Права этого сотрудника: из последнего ответа кассы, пока нет — из входа */
export function useRights(): { revenue: boolean; payout: boolean; free: boolean; fine: boolean; credit: boolean; collect: boolean } {
  const { data, me } = useHall();
  return data?.rights ?? me.rights ?? NO_RIGHTS;
}

export function useHall(): HallState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useHall вне HallProvider');
  return v;
}

const wantsLocked = (pc: PcView) => !(pc.session && pc.session.status === 'active');

export function HallProvider({ me, children }: { me: StaffView; children: ReactNode }) {
  const [data, setData] = useState<HallData | null>(null);
  const [offline, setOffline] = useState(false);
  const [mismatch, setMismatch] = useState<ReadonlySet<number>>(new Set());
  const clockRef = useRef({ server: Date.now(), local: performance.now() });
  const since = useRef(new Map<number, number>());
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const next = await get<HallData>('/hall');
      clockRef.current = { server: next.now, local: performance.now() };
      setClubTz(next.tzOffsetMin);
      const bad = new Set<number>();
      for (const pc of next.pcs) {
        const differs = pc.online && !pc.service && !!pc.reported && pc.reported.locked !== wantsLocked(pc);
        if (!differs) since.current.delete(pc.id);
        else {
          const from = since.current.get(pc.id) ?? next.now;
          since.current.set(pc.id, from);
          if (next.now - from >= MISMATCH_AFTER_MS) bad.add(pc.id);
        }
      }
      setMismatch((cur) => (cur.size === bad.size && [...bad].every((id) => cur.has(id)) ? cur : bad));
      setData(next);
      setOffline(false);
    } catch (err) {
      // Потерянный вход обрабатывается в api.ts; здесь — только «сервер не отвечает»
      if ((err as { code?: string }).code === 'NETWORK') setOffline(true);
    } finally {
      busy.current = false;
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  const serverNow = useCallback(() => clockRef.current.server + (performance.now() - clockRef.current.local), []);
  const value = useMemo(() => ({ data, offline, mismatch, me, refresh, serverNow }), [data, offline, mismatch, me, refresh, serverNow]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Перерисовка раз в полсекунды — для обратного отсчёта */
export function useTick(ms = 500): void {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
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
