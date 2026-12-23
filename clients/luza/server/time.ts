import type { Slot } from './types.ts';

/** В Узбекистане нет перехода на летнее время — сдвиг постоянный */
const ZONE = '+05:00';
const HOUR = 3_600_000;
const STEP = HOUR / 2;
const MAX_HOURS = 5;

const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm.slice(0, 5)}:00${ZONE}`);
const dateOf = (ms: number) => new Date(ms + 5 * HOUR).toISOString().slice(0, 10);
export const addDays = (date: string, n: number) => dateOf(at(date, '12:00') + n * 24 * HOUR);

/** Часы работы в этот день; закрываемся за полночь — конец уже завтра */
export function workDay(date: string, open: string, close: string): { from: number; to: number } {
  const from = at(date, open);
  const to = at(date, close);
  return { from, to: to <= from ? to + 24 * HOUR : to };
}

/** Какой сейчас рабочий день: в два часа ночи — ещё вчерашний */
export function today(now: number, open: string, close: string): string {
  const yesterday = addDays(dateOf(now), -1);
  return now < workDay(yesterday, open, close).to ? yesterday : dateOf(now);
}

export interface Busy {
  from: number;
  to: number;
}

/** Свободные начала брони: шаг полчаса, не короче часа, до следующей брони или закрытия */
export function slots(day: { from: number; to: number }, busy: Busy[], now: number): Slot[] {
  const out: Slot[] = [];
  const first = Math.max(day.from, Math.ceil(now / STEP) * STEP);
  for (let t = first; t + HOUR <= day.to; t += STEP) {
    if (busy.some((b) => b.from <= t && b.to > t)) continue;
    const next = Math.min(day.to, ...busy.filter((b) => b.from > t).map((b) => b.from));
    const hours = Math.min(MAX_HOURS, Math.floor((next - t) / HOUR));
    if (hours >= 1) out.push({ at: new Date(t).toISOString(), hours });
  }
  return out;
}
