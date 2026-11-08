import type { ActiveSession } from './stations.types';

/**
 * Те же формулы, что на сервере (backend/src/modules/sessions/billing.ts) — только для отображения.
 * Деньги при закрытии всегда считает сервер.
 */
export function calcAmount(minutes: number, hourlyRate: number): number {
  if (minutes <= 0) return 0;
  return Math.ceil((minutes * hourlyRate) / 60 / 100) * 100;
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
  const started = new Date(s.startedAt).getTime();
  let ms = now - started - s.pausedSeconds * 1000;
  if (s.pausedAt) ms -= Math.max(0, now - new Date(s.pausedAt).getTime());
  ms = Math.max(0, ms);
  const minutes = ms > 0 ? Math.ceil(ms / 60000) : 0;
  let timeAmount: number;
  if (s.mode === 'unlimited' || s.plannedMinutes === null || s.fixedAmount === null) {
    timeAmount = calcAmount(minutes, s.hourlyRate);
  } else {
    timeAmount = s.fixedAmount + calcAmount(Math.max(0, minutes - s.plannedMinutes), s.hourlyRate);
  }
  const billableSeconds = Math.floor(ms / 1000);
  const remainingSeconds = s.plannedMinutes !== null ? s.plannedMinutes * 60 - billableSeconds : null;
  return {
    billableSeconds,
    minutes,
    timeAmount,
    totalAmount: timeAmount + s.barAmount,
    remainingSeconds,
    timeUp: remainingSeconds !== null && remainingSeconds <= 0,
    warn: remainingSeconds !== null && remainingSeconds > 0 && remainingSeconds <= 5 * 60,
    paused: !!s.pausedAt,
    earlyAmount: s.mode === 'unlimited' || s.plannedMinutes === null || s.fixedAmount === null || minutes >= s.plannedMinutes ? null : Math.min(s.fixedAmount, calcAmount(minutes, s.hourlyRate)),
  };
}
