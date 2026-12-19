import { billableSeconds, calcEarlyCharge, calcMinutes, calcTimeCharge, FORGOTTEN_AFTER_MIN } from '../sessions/sessions.billing';
import type { ActiveSession } from './stations.types';

/**
 * Живой счёт сессии на экране — формулами сервера (sessions/sessions.billing.ts, один файл на сервер и экран).
 * Деньги при закрытии всегда считает сервер; здесь — только то, что видно, пока сессия идёт.
 */

export { FORGOTTEN_AFTER_MIN };

/**
 * Стена часов с момента старта, паузы её не уменьшают: стол занят, даже если время стоит.
 * Купленный пакет не тревожит, пока его окно не кончилось (паузы окно удлиняют).
 */
export function sessionForgotten(
  s: { startedAt: string; plannedMinutes: number | null; pausedSeconds: number },
  now: number,
): { forgotten: boolean; overDay: boolean; elapsedMin: number } {
  const started = new Date(s.startedAt).getTime();
  const elapsedMin = Math.max(0, Math.floor((now - started) / 60000));
  const covered = s.plannedMinutes != null && started + (s.plannedMinutes * 60 + s.pausedSeconds) * 1000 >= now;
  const forgotten = elapsedMin >= FORGOTTEN_AFTER_MIN && !covered;
  return { forgotten, overDay: forgotten && elapsedMin >= 24 * 60, elapsedMin };
}

export interface Live {
  billableSeconds: number;
  minutes: number;
  timeAmount: number;
  totalAmount: number;
  remainingSeconds: number | null;
  timeUp: boolean;
  warn: boolean;
  paused: boolean;
  /** Досрочно: сыгранное по тарифу, не дороже купленного блока; null — без лимита или время вышло */
  earlyAmount: number | null;
}

export function liveSession(s: ActiveSession, now: number): Live {
  const start = new Date(s.startedAt);
  const end = new Date(now);
  const pausedAt = s.pausedAt ? new Date(s.pausedAt) : null;
  const seconds = billableSeconds(start, end, s.pausedSeconds, pausedAt);
  const minutes = calcMinutes(start, end, s.pausedSeconds, pausedAt);
  const plan = { mode: s.mode, minutes, hourlyRate: s.hourlyRate, plannedMinutes: s.plannedMinutes, fixedAmount: s.fixedAmount };
  const timeAmount = calcTimeCharge(plan);
  const remainingSeconds = s.plannedMinutes !== null ? s.plannedMinutes * 60 - seconds : null;
  return {
    billableSeconds: seconds,
    minutes,
    timeAmount,
    totalAmount: timeAmount + s.barAmount,
    remainingSeconds,
    timeUp: remainingSeconds !== null && remainingSeconds <= 0,
    warn: remainingSeconds !== null && remainingSeconds > 0 && remainingSeconds <= 5 * 60,
    paused: !!s.pausedAt,
    earlyAmount: calcEarlyCharge(plan),
  };
}
