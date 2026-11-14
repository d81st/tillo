/**
 * Расчёт времени и денег ПК-зала — единственное место формул. Правила те же, что у точек на сайте:
 * начатая минута оплачивается, паузы не считаются, сумма округляется вверх до 100 сум.
 * Отличие — цена часа может зависеть от времени суток (дневной, вечерний, ночной тариф).
 */

/** Цена часа в части суток: минуты от полуночи [from, to). from > to — промежуток через полночь (22:00–08:00) */
export interface Band {
  from: number;
  to: number;
  hourlyRate: number;
}

/** Тариф зоны: обычная цена часа и промежутки суток с другой ценой */
export interface Tariff {
  zone: string;
  hourlyRate: number;
  bands: Band[];
}

/** Отрезок игры: от и до (мс). Пауза закрывает отрезок, продолжение открывает новый */
export interface Segment {
  from: number;
  to: number | null;
}

export const ROUND_TO = 100;
const MINUTE = 60_000;
const DAY_MINUTES = 1440;

export const roundUp = (amount: number): number => (amount <= 0 ? 0 : Math.ceil(amount / ROUND_TO) * ROUND_TO);

/** Минута суток по часам клуба. tzOffsetMin — смещение от UTC в минутах (Ташкент: +300) */
export function minuteOfDay(ms: number, tzOffsetMin: number): number {
  const m = Math.floor(ms / MINUTE) + tzOffsetMin;
  return ((m % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
}

const inBand = (b: Band, minute: number): boolean => (b.from <= b.to ? minute >= b.from && minute < b.to : minute >= b.from || minute < b.to);

/** Цена часа в эту минуту суток: первый подходящий промежуток, иначе обычная цена */
export function rateAt(t: Tariff, minute: number): number {
  for (const b of t.bands) if (inBand(b, minute)) return b.hourlyRate;
  return t.hourlyRate;
}

/** Сколько стоит minutes минут игры подряд с момента fromMs — без округления */
export function costOfMinutes(t: Tariff, fromMs: number, minutes: number, tzOffsetMin: number): number {
  let cost = 0;
  let minute = minuteOfDay(fromMs, tzOffsetMin);
  for (let i = 0; i < minutes; i++) {
    cost += rateAt(t, minute) / 60;
    minute = minute + 1 === DAY_MINUTES ? 0 : minute + 1;
  }
  return cost;
}

/** Цена купленного времени: minutes минут с момента fromMs */
export function priceForMinutes(t: Tariff, fromMs: number, minutes: number, tzOffsetMin: number): number {
  return roundUp(costOfMinutes(t, fromMs, minutes, tzOffsetMin));
}

/** Сколько минут можно сыграть на сумму, начиная с fromMs (режим «по сумме»). Не больше maxMinutes */
export function minutesForAmount(t: Tariff, fromMs: number, amount: number, tzOffsetMin: number, maxMinutes = 3 * DAY_MINUTES): number {
  let cost = 0;
  let minute = minuteOfDay(fromMs, tzOffsetMin);
  let n = 0;
  while (n < maxMinutes) {
    const step = rateAt(t, minute) / 60;
    // Бесплатная минута (цена 0) деньги не тратит, но и вечно играть на них нельзя — её ограничивает maxMinutes
    if (cost + step > amount + 1e-9) break;
    cost += step;
    n++;
    minute = minute + 1 === DAY_MINUTES ? 0 : minute + 1;
  }
  return n;
}

/** Сколько сыграно: сумма отрезков; незакрытый отрезок считается до now */
export function playedMs(segments: Segment[], now: number): number {
  let ms = 0;
  for (const s of segments) ms += Math.max(0, (s.to ?? now) - s.from);
  return ms;
}

/** Сыгранные минуты: начатая минута оплачивается */
export function playedMinutes(segments: Segment[], now: number): number {
  const ms = playedMs(segments, now);
  return ms <= 0 ? 0 : Math.ceil(ms / MINUTE);
}

/**
 * Сколько стоит сыгранное по тарифу — без округления. Каждая начатая минута игры стоит по цене того времени
 * суток, когда она началась: посидел с 21:50 до 22:10 — десять минут по вечерней цене и десять по ночной.
 */
export function costOfPlay(t: Tariff, segments: Segment[], now: number, tzOffsetMin: number): number {
  const total = playedMinutes(segments, now);
  let cost = 0;
  let k = 0;
  // Сколько игры набежало до текущего отрезка: по нему находим, когда по часам началась k-я минута игры
  let before = 0;
  for (const s of segments) {
    const len = Math.max(0, (s.to ?? now) - s.from);
    while (k < total && k * MINUTE < before + len) {
      const startedAt = s.from + (k * MINUTE - before);
      cost += rateAt(t, minuteOfDay(startedAt, tzOffsetMin)) / 60;
      k++;
    }
    before += len;
  }
  return cost;
}

/**
 * Сколько взять при завершении. Куплено время и оно сыграно целиком — купленная цена. Ушёл раньше —
 * сыгранное по тарифу, но не дороже купленного. Без лимита (paid === null) — сыгранное по тарифу.
 */
export function chargeFor(p: { paid: number | null; plannedMinutes: number | null; tariff: Tariff; segments: Segment[]; now: number; tzOffsetMin: number }): number {
  const byTariff = roundUp(costOfPlay(p.tariff, p.segments, p.now, p.tzOffsetMin));
  if (p.paid === null || p.plannedMinutes === null) return byTariff;
  if (playedMinutes(p.segments, p.now) >= p.plannedMinutes) return p.paid;
  return Math.min(p.paid, byTariff);
}

/** Пакет: фиксированная цена за несколько часов или «до утра» */
export interface Package {
  id: number;
  name: string;
  /** Зона, для которой пакет; пустая строка — любая */
  zone: string;
  /** Длительность в минутах — либо untilMinute */
  minutes: number | null;
  /** Играть до этой минуты суток (ночной пакет «до 08:00») */
  untilMinute: number | null;
  price: number;
  /** Когда пакет можно купить: минуты суток [saleFrom, saleTo); null — всегда */
  saleFrom: number | null;
  saleTo: number | null;
}

export function packageOnSale(p: Package, nowMs: number, tzOffsetMin: number): boolean {
  if (p.saleFrom === null || p.saleTo === null) return true;
  return inBand({ from: p.saleFrom, to: p.saleTo, hourlyRate: 0 }, minuteOfDay(nowMs, tzOffsetMin));
}

/** На сколько минут пакет, купленный сейчас */
export function packageMinutes(p: Package, nowMs: number, tzOffsetMin: number): number {
  if (p.untilMinute === null) return p.minutes ?? 0;
  const now = minuteOfDay(nowMs, tzOffsetMin);
  const left = (p.untilMinute - now + DAY_MINUTES) % DAY_MINUTES;
  // Купили ровно в минуту окончания — это пакет на сутки вперёд, а не на ноль минут
  return left === 0 ? DAY_MINUTES : left;
}
