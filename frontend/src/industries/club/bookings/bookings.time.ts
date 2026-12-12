import { formatTime } from '../../../shared/format';
import type { Booking } from '../../../shared/types';

/** Брони без разметки: время брони и состояние «ждём / опаздывает» по часам — общее для React и Solid */

export function bookingRange(b: Pick<Booking, 'startsAt' | 'endsAt' | 'unlimited'>): string {
  return b.unlimited ? `${formatTime(b.startsAt)} · без лимита` : `${formatTime(b.startsAt)}–${formatTime(b.endsAt)}`;
}

/**
 * «Ждём» и «опаздывает» по текущему времени — так же, как считает сервер (bookings.service.ts): время брони пришло —
 * ждём; прошло graceMin минут — опаздывает. Экран пересчитывает это сам по часам, а не опрашивает сервер.
 */
export function withClock<B extends Pick<Booking, 'status' | 'startsAt' | 'waiting' | 'late'>>(b: B, now: number, graceMin: number): B {
  const booked = b.status === 'booked';
  const starts = new Date(b.startsAt).getTime();
  const waiting = booked && now >= starts;
  const late = booked && now >= starts + graceMin * 60_000;
  return waiting === b.waiting && late === b.late ? b : { ...b, waiting, late };
}

/**
 * Когда что-то в днях броней поменяется само (без запросов): ближайший момент, когда ожидаемая бронь станет «ждём»,
 * «опаздывает» или «не пришёл» (последнее отмечает сервер при чтении — тогда день нужно перечитать)
 */
export function nextNoShowAt(rows: Array<Pick<Booking, 'status' | 'startsAt'>>, noShowMin: number, now: number): number | null {
  let next: number | null = null;
  for (const b of rows) {
    if (b.status !== 'booked') continue;
    const t = new Date(b.startsAt).getTime() + noShowMin * 60_000;
    if (t > now && (next === null || t < next)) next = t;
  }
  return next;
}

/** Темы, после которых брони дня и точки календаря перечитываются: брони, сессии (клиент пришёл), турниры (бронь стола) */
export const BOOKING_TOPICS = ['bookings', 'sessions', 'tournaments'];
