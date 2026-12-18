/** Как касса показывает деньги и время. Часы — клуба (смещение приходит с сервера), а не браузера */

let tzOffsetMin = 300;
export const setClubTz = (min: number) => {
  tzOffsetMin = min;
};

const group = (n: number) => String(Math.abs(Math.trunc(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

/** 12 000 */
export const num = (n: number): string => (n < 0 ? '−' : '') + group(n);
/** 12 000 сум */
export const sum = (n: number): string => `${num(n)} сум`;
/** +12 000 / −1 000 — для расхождений */
export const signed = (n: number): string => (n > 0 ? '+' : n < 0 ? '−' : '') + group(n);

const pad = (n: number) => String(n).padStart(2, '0');
const clubDate = (ms: number) => new Date(ms + tzOffsetMin * 60_000);

/** 14:05 */
export const clock = (ms: number): string => {
  const d = clubDate(ms);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};

/** 16.11, 14:05 */
export const dayClock = (ms: number): string => {
  const d = clubDate(ms);
  return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}, ${clock(ms)}`;
};

/** Минута суток → 23:00 */
export const minuteClock = (m: number): string => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;

/** 23:00 → минута суток; не разобрать — null */
export const parseMinute = (s: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h <= 24 && min < 60 && h * 60 + min <= 1440 ? h * 60 + min : null;
};

/** Обратный отсчёт: 1:04:09 или 04:09 */
export const countdown = (ms: number): string => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
};

/** 90 → «1 ч 30 мин» */
export const duration = (minutes: number): string => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h && m) return `${h} ч ${m} мин`;
  return h ? `${h} ч` : `${m} мин`;
};

/** Число из поля ввода: «12 000» → 12000; пусто или мусор → 0 */
export const toInt = (s: string): number => {
  const n = Number(s.replace(/[^\d]/g, ''));
  return Number.isSafeInteger(n) ? n : 0;
};

/** Сумма в поле ввода с пробелами между тысячами */
export const moneyInput = (s: string): string => {
  const d = s.replace(/[^\d]/g, '').replace(/^0+(?=\d)/, '');
  return d.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
};

/** Бонус за пополнение — та же формула, что на сервере зала (hall.ts, bonusOf): касса показывает его заранее */
export const bonusOf = (tiers: Array<{ from: number; percent: number }>, amount: number): number => {
  const tier = [...tiers].sort((a, b) => b.from - a.from).find((t) => amount >= t.from);
  return tier ? Math.floor((amount * tier.percent) / 100 / 100) * 100 : 0;
};

/** «Общий» вместо пустой зоны */
export const zoneName = (zone: string): string => zone || 'Общий зал';

const DAY_NAMES = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
/** Порядок дней в строке выбора: неделя с понедельника */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
export const dayName = (d: number): string => DAY_NAMES[d] ?? '';

/** «Пн–Пт», «Сб, Вс»; пусто — каждый день */
export function daysLabel(days: number[] | undefined): string {
  if (!days || days.length === 0 || days.length === 7) return '';
  const set = new Set(days);
  const order = WEEK_ORDER.filter((d) => set.has(d));
  const parts: string[] = [];
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1] === (order[j] + 1) % 7) j++;
    parts.push(j - i >= 2 ? `${dayName(order[i])}–${dayName(order[j])}` : order.slice(i, j + 1).map(dayName).join(', '));
    i = j + 1;
  }
  return parts.join(', ');
}
