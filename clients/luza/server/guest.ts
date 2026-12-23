import { Refusal, type Out, type Tillo } from './tillo.ts';
import { addDays, slots, today, workDay } from './time.ts';
import type { Hall, HallTable, Slot } from './types.ts';

/** То, что видит гость. От имени «Сайта»; наружу — только собранное здесь руками, ответы ядра целиком не отдаём */

type Station = Out<'/club/stations/list'>[number];

/** Свежесть общая на всех гостей: сколько бы их ни пришло, ядро спрашиваем не чаще */
function remember<T>(ms: number, load: () => Promise<T>): () => Promise<T> {
  let at = 0;
  let value: Promise<T> | null = null;
  return () => {
    if (!value || Date.now() - at > ms) {
      at = Date.now();
      value = load();
      value.catch(() => (value = null));
    }
    return value;
  };
}

export const active = (list: Station[]) => list.filter((s) => s.isActive).sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);

const freeAt = (s: Station) => (s.activeSession?.remainingSeconds != null ? Date.now() + Math.max(0, s.activeSession.remainingSeconds) * 1000 : null);

function table(s: Station, i: number): HallTable {
  const t = freeAt(s);
  return {
    id: s.id,
    no: i + 1,
    name: s.name,
    zone: s.zone,
    kind: s.icon === 'billiard' ? 'table' : 'console',
    price: s.hourlyRate,
    free: !s.activeSession,
    freeAt: t === null ? null : new Date(t).toISOString(),
  };
}

export function guest(core: Tillo) {
  const stations = remember(4_000, () => core('/club/stations/list', {}));
  const rules = remember(60_000, () => core('/settings/business', {}));
  const prices = remember(60_000, () => Promise.all([core('/settings/ratePlans/list', {}), core('/settings/packages/list', { active: true }), core('/products/list', {})]));

  async function days(): Promise<string[]> {
    const r = await rules();
    const first = today(Date.now(), r.openTime, r.closeTime);
    return Array.from({ length: Math.min(7, r.bookingDaysAhead) }, (_, i) => addDays(first, i));
  }

  async function hall(): Promise<Hall> {
    const [list, r, [rates, packages, products], dates] = await Promise.all([stations(), rules(), prices(), days()]);
    return {
      phone: r.phone,
      address: r.address,
      open: r.openTime.slice(0, 5),
      close: r.closeTime.slice(0, 5),
      tables: active(list).map(table),
      days: dates,
      rates: rates.filter((x) => x.isActive && x.stationId === null).sort((a, b) => b.priority - a.priority).map((x) => ({ name: x.name, zone: x.zone, from: x.startsAt.slice(0, 5), to: x.endsAt.slice(0, 5), days: x.daysMask, price: x.hourlyRate })),
      packages: packages.map((x) => ({ name: x.name, zone: x.zone, price: x.price })),
      bar: products.filter((x) => x.isActive && x.forSale && !x.outOfStock && x.price > 0).map((x) => ({ name: x.name, price: x.price })),
    };
  }

  async function free(tableId: number, date: string): Promise<Slot[]> {
    if (!(await days()).includes(date)) return [];
    const [day, list, r] = await Promise.all([core('/club/bookings/day', { date }), stations(), rules()]);
    const busy = day.rows.filter((b) => b.stationId === tableId && b.status === 'booked').map((b) => ({ from: Date.parse(b.startsAt), to: Date.parse(b.endsAt) }));
    const now = list.find((s) => s.id === tableId);
    if (!now?.isActive) return [];
    // Играют без лимита — когда закончат, неизвестно: ближайшие два часа не обещаем
    if (now.activeSession) busy.push({ from: 0, to: freeAt(now) ?? Date.now() + 2 * 3_600_000 });
    return slots(workDay(date, r.openTime, r.closeTime), busy, Date.now());
  }

  async function book(b: { tableId: number; date: string; at: string; hours: number; name: string; phone: string }, once: string): Promise<void> {
    // Время проверяем сами: браузер мог прислать что угодно
    const slot = (await free(b.tableId, b.date)).find((s) => s.at === b.at);
    if (!slot || b.hours < 1 || b.hours > slot.hours) throw new Refusal(409, 'TAKEN', 'Это время уже заняли. Выберите другое');
    try {
      await core('/club/bookings/save', { stationId: b.tableId, startsAt: b.at, minutes: b.hours * 60, customerName: b.name, phone: b.phone, note: 'С сайта', unlimited: false }, { once });
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      // Текст ядра — для кассира: «уже бронь: 19:00–21:00, Азиз». Гостю — без чужих имён
      if (e.status === 409) throw new Refusal(409, 'TAKEN', 'Это время уже заняли. Выберите другое');
      if (e.status === 400) throw new Refusal(400, 'CHECK', 'Проверьте имя и номер телефона');
      throw new Refusal(503, 'NO_BOOKING', 'Не получилось записать. Позвоните нам — запишем по телефону');
    }
  }
  return { hall, free, book };
}
