import { config } from '../../config.js';

/** Локальное время клуба: минуты от полуночи и день недели (0 = пн … 6 = вс) */
export function businessLocalNow(at: Date = new Date()): { minutesOfDay: number; dow: number; date: string } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: config.businessTimezone,
    hour12: false,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const hour = Number(get('hour')) % 24;
  const minute = Number(get('minute'));
  const dows = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return {
    minutesOfDay: hour * 60 + minute,
    dow: Math.max(0, dows.indexOf(get('weekday'))),
    date: `${get('year')}-${get('month')}-${get('day')}`,
  };
}

/** 'HH:MM' или 'HH:MM:SS' → минуты от полуночи */
export function timeToMinutes(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return (h % 24) * 60 + (m || 0);
}

/** Попадает ли момент (минуты от полуночи) в окно [from, to), в т.ч. через полночь */
export function inWindow(minute: number, from: number, to: number): boolean {
  if (from === to) return true;
  if (from < to) return minute >= from && minute < to;
  return minute >= from || minute < to;
}

/** Сколько минут до ближайшего наступления времени суток t (для пакетов «до 08:00») */
export function minutesUntil(t: string, at: Date = new Date()): number {
  const now = businessLocalNow(at).minutesOfDay;
  const target = timeToMinutes(t);
  const diff = (target - now + 1440) % 1440;
  return diff === 0 ? 1440 : diff;
}

export function todayInBusinessTz(): string {
  return businessLocalNow().date;
}
