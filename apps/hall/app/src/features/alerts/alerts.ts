import type { HallData } from '../../shared/types';

/**
 * О чём касса сообщает звуком. Сравниваются два соседних ответа сервера зала: что было и что стало.
 * Без звука и без экрана — поэтому правила проверяет обычный тест (apps/hall/src/alerts.test.ts).
 */

/** Порядок — от срочного к спокойному: в нём сигналы и звучат, если случилось сразу несколько */
export const ALERTS = ['call', 'lost', 'end', 'self'] as const;
export type AlertKind = (typeof ALERTS)[number];

export interface Alert {
  kind: AlertKind;
  text: string;
}

/** Что нужно помнить от прошлого ответа */
export interface Snapshot {
  pcs: Map<number, { online: boolean; called: boolean; session: { id: number; endsAt: number | null; active: boolean } | null }>;
}

export const snapshotOf = (data: Pick<HallData, 'pcs'>): Snapshot => ({
  pcs: new Map(
    data.pcs.map((pc) => [
      pc.id,
      { online: pc.online, called: pc.callAt !== null, session: pc.session ? { id: pc.session.id, endsAt: pc.session.endsAt, active: pc.session.status === 'active' } : null },
    ]),
  ),
});

/** Касса закрывает сессию раз в секунду, экран спрашивает раз в две: время конца к этому ответу уже прошло */
const END_SLACK_MS = 1500;

/**
 * Что случилось между ответами. prev = null — экран только открыли (или сервер зала молчал): о старом не звоним,
 * кроме гостя, который всё ещё ждёт администратора.
 */
export function alertsBetween(prev: Snapshot | null, next: Pick<HallData, 'pcs' | 'now'>): Alert[] {
  const out: Alert[] = [];
  for (const pc of next.pcs) {
    const was = prev?.pcs.get(pc.id);
    if (pc.callAt !== null && !was?.called) out.push({ kind: 'call', text: `${pc.name}: зовут администратора` });
    if (!was) continue;
    // Выключенный свободный компьютер — обычное дело; пропал тот, за которым играют, — нет
    if (was.online && !pc.online && was.session) out.push({ kind: 'lost', text: `${pc.name}: пропала связь, за ним играют` });
    // Кассир завершил сам — он это и так знает; сигнал — только когда вышло время
    if (was.session?.active && was.session.endsAt !== null && was.session.id !== pc.session?.id && next.now >= was.session.endsAt - END_SLACK_MS) {
      out.push({ kind: 'end', text: `${pc.name}: время вышло` });
    }
    if (pc.session?.self && pc.session.id !== was.session?.id) out.push({ kind: 'self', text: `${pc.name}: сел ${pc.session.guestName || 'гость'}` });
  }
  return out.sort((a, b) => ALERTS.indexOf(a.kind) - ALERTS.indexOf(b.kind));
}
