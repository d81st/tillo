/**
 * Расчёт стоимости сессии — единственное место формул: и для сервера, и для экрана (stations/stations.billing.ts
 * берёт их отсюда — модуль клуба один, копия формул больше не нужна).
 * Минуты: начатая минута оплачивается; паузы вычитаются.
 * Сумма округляется вверх до 100 сум.
 */

export type SessionMode = 'unlimited' | 'time' | 'amount' | 'package';

/** Оплачиваемые секунды: от старта до конца минус паузы (включая текущую) */
export function billableSeconds(
  startedAt: Date,
  endedAt: Date,
  pausedSeconds = 0,
  pausedAt: Date | null = null,
): number {
  let ms = endedAt.getTime() - startedAt.getTime() - pausedSeconds * 1000;
  if (pausedAt) ms -= Math.max(0, endedAt.getTime() - pausedAt.getTime());
  return Math.max(0, Math.floor(ms / 1000));
}

export function calcMinutes(
  startedAt: Date,
  endedAt: Date,
  pausedSeconds = 0,
  pausedAt: Date | null = null,
): number {
  let ms = endedAt.getTime() - startedAt.getTime() - pausedSeconds * 1000;
  if (pausedAt) ms -= Math.max(0, endedAt.getTime() - pausedAt.getTime());
  if (ms <= 0) return 0;
  return Math.ceil(ms / 60000);
}

export function calcAmount(minutes: number, hourlyRate: number): number {
  if (minutes <= 0) return 0;
  const raw = (minutes * hourlyRate) / 60;
  return Math.ceil(raw / 100) * 100;
}

/** Сколько минут можно сыграть на сумму (режим «по сумме») */
export function minutesForAmount(amount: number, hourlyRate: number): number {
  if (hourlyRate <= 0) return 0;
  return Math.floor((amount * 60) / hourlyRate);
}

/**
 * Сумма за время.
 * Без лимита — по факту. С лимитом/пакетом — купленный блок (фиксированная цена)
 * плюс перерасход сверх лимита по тарифу сессии.
 */
export function calcTimeCharge(p: {
  mode: SessionMode;
  minutes: number;
  hourlyRate: number;
  plannedMinutes: number | null;
  fixedAmount: number | null;
}): number {
  if (p.mode === 'unlimited' || p.plannedMinutes === null || p.fixedAmount === null) {
    return calcAmount(p.minutes, p.hourlyRate);
  }
  const over = Math.max(0, p.minutes - p.plannedMinutes);
  return p.fixedAmount + calcAmount(over, p.hourlyRate);
}

/**
 * Досрочное завершение купленного блока: сыгранные минуты по тарифу сессии, но не дороже блока.
 * null — не применимо (без лимита или купленное время уже вышло).
 */
export function calcEarlyCharge(p: {
  mode: SessionMode;
  minutes: number;
  hourlyRate: number;
  plannedMinutes: number | null;
  fixedAmount: number | null;
}): number | null {
  if (p.mode === 'unlimited' || p.plannedMinutes === null || p.fixedAmount === null) return null;
  if (p.minutes >= p.plannedMinutes) return null;
  return Math.min(p.fixedAmount, calcAmount(p.minutes, p.hourlyRate));
}

/** Сумма бара сессии — только по чекам (sales.total), позиции не участвуют: без размножения строк */
export function calcBarTotal(sales: Array<{ total: number | string }>): number {
  return sales.reduce((s, r) => s + Number(r.total), 0);
}

/** Итого к оплате: время + бар − скидка, не меньше нуля */
export function calcTotalDue(timeAmount: number, barAmount: number, discount: number): number {
  return Math.max(0, timeAmount + barAmount - discount);
}

/**
 * Сессия без купленного времени дольше этого — касса просит подтвердить сумму. Тот же порог, что у Telegram владельцу;
 * экран берёт его отсюда же (stations/stations.billing.ts).
 */
export const FORGOTTEN_AFTER_MIN = 6 * 60;

/** Стена часов с момента старта. Пакет не тревожит, пока его окно не кончилось (паузы окно удлиняют). */
export function sessionForgotten(s: { started_at: Date | string; planned_minutes: number | null; paused_seconds: number }, now: Date): boolean {
  const started = new Date(s.started_at).getTime();
  const elapsedMin = Math.floor((now.getTime() - started) / 60000);
  if (elapsedMin < FORGOTTEN_AFTER_MIN) return false;
  if (s.planned_minutes == null) return true;
  return started + (s.planned_minutes * 60 + s.paused_seconds) * 1000 < now.getTime();
}

/** Скидка процентом от (время + бар), округление вверх до 100 сум, не больше базы */
export function discountFromPercent(base: number, percent: number): number {
  if (percent <= 0) return 0;
  return Math.min(base, Math.ceil((base * percent) / 100 / 100) * 100);
}
