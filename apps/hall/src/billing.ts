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
  /**
   * Дни недели, когда промежуток действует: 0 — воскресенье … 6 — суббота. Нет или пусто — каждый день.
   * Промежуток через полночь принадлежит дню своего начала: «пт 22:00–08:00» — это пятничный вечер и ночь на субботу.
   */
  days?: number[];
}

/** Тариф зоны: обычная цена часа и промежутки суток с другой ценой */
export interface Tariff {
  zone: string;
  hourlyRate: number;
  bands: Band[];
  /** Скидка гостя, % (0–100), по накопленным тратам; запоминается в сессии вместе с тарифом. Нет — без скидки */
  discountPct?: number;
}

/** Доля цены, которую платит гость: без скидки 100, со скидкой 10 % — 90 */
const payShare = (t: Tariff): number => 100 - Math.min(100, Math.max(0, t.discountPct ?? 0));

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

/** День недели (0 — воскресенье) и минута суток для минуты по часам клуба с 1970 года (01.01.1970 — четверг) */
function slotOf(localMinutes: number): { minute: number; dow: number } {
  const day = Math.floor(localMinutes / DAY_MINUTES);
  return { minute: localMinutes - day * DAY_MINUTES, dow: (((day + 4) % 7) + 7) % 7 };
}

/** Минута по часам клуба с 1970 года (целая, начатая) */
const localMinuteOf = (ms: number, tzOffsetMin: number): number => Math.floor(ms / MINUTE) + tzOffsetMin;

/** Действует ли промежуток в эту минуту этого дня недели */
export function bandApplies(b: Band, minute: number, dow: number): boolean {
  if (!inBand(b, minute)) return false;
  if (!b.days || b.days.length === 0) return true;
  // Ночная часть промежутка через полночь (до «to») — продолжение вчерашнего дня
  const owner = b.from > b.to && minute < b.to ? (dow + 6) % 7 : dow;
  return b.days.includes(owner);
}

/** Цена часа в эту минуту суток этого дня недели: первый подходящий промежуток, иначе обычная цена */
export function rateAt(t: Tariff, minute: number, dow = 0): number {
  for (const b of t.bands) if (bandApplies(b, minute, dow)) return b.hourlyRate;
  return t.hourlyRate;
}

/** Цена часа в момент ms по часам клуба */
export function rateAtMs(t: Tariff, ms: number, tzOffsetMin: number): number {
  const { minute, dow } = slotOf(localMinuteOf(ms, tzOffsetMin));
  return rateAt(t, minute, dow);
}

/*
 * Деньги считаются в целых числах: складываем цены часа по минутам (целые сумы) и делим на 60 один раз в конце.
 * Если складывать дробные «цены минуты», ошибка округления накапливается и час за 19 500 превращается в 19 600.
 */

/** Сколько стоит minutes минут игры подряд с момента fromMs — без округления */
export function costOfMinutes(t: Tariff, fromMs: number, minutes: number, tzOffsetMin: number): number {
  let rates = 0;
  const start = localMinuteOf(fromMs, tzOffsetMin);
  for (let i = 0; i < minutes; i++) {
    const { minute, dow } = slotOf(start + i);
    rates += rateAt(t, minute, dow);
  }
  return (rates * payShare(t)) / 6000;
}

/** Цена купленного времени: minutes минут с момента fromMs */
export function priceForMinutes(t: Tariff, fromMs: number, minutes: number, tzOffsetMin: number): number {
  return roundUp(costOfMinutes(t, fromMs, minutes, tzOffsetMin));
}

/** Сколько минут можно сыграть на сумму, начиная с fromMs (режим «по сумме»). Не больше maxMinutes */
export function minutesForAmount(t: Tariff, fromMs: number, amount: number, tzOffsetMin: number, maxMinutes = 3 * DAY_MINUTES): number {
  // Сравниваем в «сумах × 60 × 100», чтобы не делить; скидка уменьшает цену минуты
  const budget = amount * 60 * 100;
  const share = payShare(t);
  let rates = 0;
  const start = localMinuteOf(fromMs, tzOffsetMin);
  let n = 0;
  // Бесплатная минута (цена 0) деньги не тратит, но и вечно играть на них нельзя — её ограничивает maxMinutes
  while (n < maxMinutes) {
    const { minute, dow } = slotOf(start + n);
    const rate = rateAt(t, minute, dow) * share;
    if (rates + rate > budget) break;
    rates += rate;
    n++;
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
  let rates = 0;
  let k = 0;
  // Сколько игры набежало до текущего отрезка: по нему находим, когда по часам началась k-я минута игры
  let before = 0;
  for (const s of segments) {
    const len = Math.max(0, (s.to ?? now) - s.from);
    while (k < total && k * MINUTE < before + len) {
      const startedAt = s.from + (k * MINUTE - before);
      rates += rateAtMs(t, startedAt, tzOffsetMin);
      k++;
    }
    before += len;
  }
  return (rates * payShare(t)) / 6000;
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

const DAY_NAMES = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

/** Дни для подписи: «Пн–Пт», «Сб, Вс», пусто — каждый день. Неделя считается с понедельника */
export function daysLabel(days: number[] | undefined): string {
  if (!days || days.length === 0 || days.length === 7) return '';
  const set = new Set(days);
  const order = [1, 2, 3, 4, 5, 6, 0].filter((d) => set.has(d));
  const parts: string[] = [];
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && (order[j + 1] === (order[j] + 1) % 7)) j++;
    parts.push(j - i >= 2 ? `${DAY_NAMES[order[i]]}–${DAY_NAMES[order[j]]}` : order.slice(i, j + 1).map((d) => DAY_NAMES[d]).join(', '));
    i = j + 1;
  }
  return parts.join(', ');
}

/** Привести дни к виду «по возрастанию, без повторов»; все семь или ни одного — null (каждый день) */
export function normalizeDays(days: number[] | undefined): number[] | undefined {
  if (!days) return undefined;
  const u = [...new Set(days)].sort((a, b) => a - b);
  return u.length === 0 || u.length === 7 ? undefined : u;
}
