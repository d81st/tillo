import { randomUUID } from 'node:crypto';
import { query, type DemoKit, type DemoScenario } from '@hub/kit';

/**
 * Демо ПК-клуба для переговоров (учебник, глава 34). Компьютерами управляет касса ПК-клуба, а сайт видит то, что она
 * присылает: сессии, пополнения балансов гостей, бар и смены. Демо подключает «кассу» тем же кодом, что настоящая,
 * и присылает месяц работы через те же адреса /api/club-app/* — со временем кассы, как при выгрузке после обрыва связи.
 */

const ZONES = [
  { zone: 'General', count: 14, rate: 12_000, specs: 'RTX 4060, i5-13400F, 165 Гц' },
  { zone: 'VIP', count: 6, rate: 18_000, specs: 'RTX 4070 Super, i7-14700F, 240 Гц' },
] as const;

const PRODUCTS = [
  { name: 'Coca-Cola 0,5', price: 10_000, costPrice: 6_500 },
  { name: 'Flash энергетик', price: 12_000, costPrice: 8_000 },
  { name: 'Adrenaline Rush', price: 18_000, costPrice: 12_000 },
  { name: 'Вода 0,5', price: 4_000, costPrice: 2_000 },
  { name: "Чипсы Lay's", price: 15_000, costPrice: 10_000 },
  { name: 'Лапша Doshirak', price: 12_000, costPrice: 6_000 },
  { name: 'Snickers', price: 9_000, costPrice: 6_000 },
] as const;

const GUESTS = [
  'Азиз', 'Бехзод', 'Жасур', 'Санжар', 'Отабек', 'Шахзод', 'Дильшод', 'Улугбек', 'Тимур', 'Рустам', 'Фарход', 'Шерзод',
  'Бобур', 'Достон', 'Акмаль', 'Нодир', 'Сардор', 'Ислом', 'Камрон', 'Мирзо', 'Абдулла', 'Жахонгир', 'Зафар', 'Комил',
] as const;
const OPERATORS = ['Алишер', 'Шохрух'] as const;

/** Ташкент — UTC+5 без перехода на летнее время */
const TZ_MS = 5 * 3_600_000;
const localDayStart = (daysAgo: number) => {
  const local = new Date(Date.now() + TZ_MS);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - daysAgo) - TZ_MS;
};
const phoneOf = (i: number) => `+998900001${String(i + 1).padStart(3, '0')}`;
const iso = (ms: number) => new Date(ms).toISOString();
const round500 = (n: number) => Math.round(n / 500) * 500;

interface Guest {
  extId: string;
  name: string;
  phone: string;
  balance: number;
}

export const pchallDemo: DemoScenario = {
  kind: 'pc_club',
  title: 'ПК-клуб: 20 компьютеров',
  businessName: 'CyberZone (демо)',
  industry: 'pc_club',
  // Смены и деньги зала ведёт касса ПК-клуба — «Смена» сайта была бы пустой
  modules: ['pchall', 'bar', 'expenses'],
  async build(k: DemoKit) {
    // Касса клуба подключается кодом из CRM — как настоящая
    const products: Array<{ id: number; name: string; price: number }> = [];
    let key = '';
    await k.at(31, '11:00', async () => {
      for (const p of PRODUCTS) {
        const r = await k.fn<{ id: number }>('owner', 'products/save', { ...p, category: 'Бар', stockQty: k.int(260, 320), trackStock: true });
        products.push({ id: r.id, name: p.name, price: p.price });
      }
      // Постоянные гости — клиенты клуба: касса узнаёт их по телефону
      for (const [i, name] of GUESTS.entries()) await k.fn('admin', 'customers/create', { name, phone: phoneOf(i), consent: true });
      const app = await k.fn<{ code: string }>('admin', 'pchall/apps/create', { name: 'Касса у стойки' });
      key = (await k.http<{ key: string }>('POST', '/club-app/pair', { code: app.code, version: '1.4.0', machine: 'KASSA-PC' })).key;
    });
    // Расходы клуба за месяц (аренда, свет и интернет) — на сайте, как у настоящего владельца. До выгрузки кассы:
    // перенос во времени касается только сделанного внутри шага
    // Аренда — первого числа, чтобы она была в «Этом месяце»
    await k.at(k.dayOfMonth() > 1 ? k.dayOfMonth() - 1 : 28, '11:30', () => k.fn('admin', 'expenses/create', { amount: 15_000_000, category: 'rent', paymentMethod: 'card', comment: 'Аренда помещения' }));
    await k.at(Math.min(5, Math.max(1, k.dayOfMonth() - 1)), '12:00', () => k.fn('admin', 'expenses/create', { amount: 2_400_000, category: 'utilities', paymentMethod: 'card', comment: 'Свет и интернет 1 Гбит/с' }));
    const app = async (method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown) => {
      const r = await k.http<{ rejected?: Array<{ error: string }> }>(method, `/club-app${path}`, body, { 'X-App-Key': key });
      // Сайт отклонил запись — демо с дырами не нужно: причина видна у администратора системы
      if (r?.rejected?.length) throw new Error(`${path}: сайт отклонил ${r.rejected.length} — ${r.rejected[0].error}`);
      return r;
    };

    const pcs = ZONES.flatMap((z) =>
      Array.from({ length: z.count }, (_, i) => ({ extId: randomUUID(), name: z.zone === 'VIP' ? `VIP-${i + 1}` : `ПК ${i + 1}`, zone: z.zone, specs: z.specs, rate: z.rate })),
    );
    await app('PUT', '/pcs', { pcs: pcs.map(({ extId, name, zone, specs }) => ({ extId, name, zone, specs })) });
    const guests: Guest[] = GUESTS.map((name, i) => ({ extId: randomUUID(), name, phone: phoneOf(i), balance: 0 }));

    const DAYS = k.days;
    for (let d = DAYS; d >= 0; d--) {
      const day0 = localDayStart(d);
      const weekend = [0, 5, 6].includes(new Date(day0 + TZ_MS).getUTCDay());
      // Только то, что уже закончилось: вчерашняя ночь может ещё идти, если демо создают после полуночи
      const until = Date.now() - 5 * 60_000;
      // Сегодня — с открытия (10:00) до «сейчас». До полудня клуб ещё пуст — берём последние часы, чтобы на показе
      // утром на пульте тоже были сессии и деньги
      const today = d === 0;
      const now = k.nowMinutes();
      const span = now >= 12 * 60 ? now - 10 * 60 : Math.max(30, Math.min(now - 10, 8 * 60));
      const busyHours = Math.min(10, Math.max(3, Math.round(span / 60)));
      const recent = (from = 0) => until - k.int(0, Math.max(1, span - 5 - from)) * 60_000;
      const operator = OPERATORS[d % 2];
      const sessions: unknown[] = [];
      const topups: unknown[] = [];
      const sales: unknown[] = [];
      let cash = 0;
      let card = 0;
      let fromBalance = 0;
      // Пополнения балансов: постоянные гости кладут деньги днём и вечером
      for (let i = 0; i < (today ? busyHours : weekend ? 12 : 8); i++) {
        const g = k.pick(guests);
        const at = today ? recent() : day0 + k.int(11 * 60, 22 * 60) * 60_000;
        if (at > until) continue;
        const amount = k.pick([20_000, 30_000, 50_000, 50_000, 100_000]);
        const viaCard = k.chance(0.3);
        g.balance += amount;
        if (viaCard) card += amount;
        else cash += amount;
        topups.push({ extId: randomUUID(), kind: 'topup', guestExtId: g.extId, guestName: g.name, guestPhone: g.phone, amount, bonus: amount >= 100_000 ? 10_000 : 0, cash: viaCard ? 0 : amount, card: viaCard ? amount : 0, other: 0, at: iso(at), balanceAfter: g.balance, operator, note: '' });
        if (amount >= 100_000) g.balance += 10_000;
      }
      // Сессии: больше вечером, в выходные — заметно больше
      const count = today ? busyHours * 3 : (weekend ? 48 : 34) + k.int(-6, 6);
      // Кто и что занято: компьютер и гость — в одном месте в одно время
      const taken = new Map<string, Array<[number, number]>>();
      for (let i = 0; i < count; i++) {
        const pc = k.pick(k.chance(0.25) ? pcs.filter((p) => p.zone === 'VIP') : pcs.filter((p) => p.zone !== 'VIP'));
        const startMin = k.chance(0.7) ? k.int(16 * 60, 23 * 60) : k.int(11 * 60, 16 * 60);
        const minutes = k.pick([60, 60, 90, 120, 120, 180, 240, 300].filter((m) => !today || m <= Math.max(60, span - 10)));
        const end = today ? recent(minutes) : day0 + (startMin + minutes) * 60_000;
        const start = end - minutes * 60_000;
        // Один компьютер — один гость: пересеклись по времени — эту сессию пропускаем
        const busy = taken.get(pc.extId) ?? [];
        if (end > until || busy.some(([a, b]) => start < b && end > a)) continue;
        taken.set(pc.extId, [...busy, [start, end]]);
        const amount = round500((pc.rate * minutes) / 60);
        // Гость с деньгами на балансе играет чаще: балансы тратятся, а не копятся весь месяц
        const here = guests.filter((x) => !(taken.get(x.extId) ?? []).some(([a, b]) => start < b && end > a));
        const rich = here.filter((x) => x.balance >= amount);
        const g = rich.length && k.chance(0.45) ? k.pick(rich) : here.length && k.chance(0.3) ? k.pick(here) : null;
        if (g) taken.set(g.extId, [...(taken.get(g.extId) ?? []), [start, end]]);
        const byBalance = g && g.balance >= amount ? amount : 0;
        if (g && byBalance) g.balance -= byBalance;
        const viaCard = !byBalance && k.chance(0.2);
        const payCash = byBalance || viaCard ? 0 : amount;
        cash += payCash;
        if (viaCard) card += amount;
        fromBalance += byBalance;
        sessions.push({
          extId: randomUUID(), pcExtId: pc.extId, pcName: pc.name, startedAt: iso(start), endedAt: iso(end), minutes, amount,
          cash: payCash, card: viaCard ? amount : 0, other: 0, customerName: g?.name ?? '', operator, tariff: pc.zone, balance: byBalance,
          ...(g ? { guestExtId: g.extId, customerPhone: g.phone, balanceAfter: g.balance } : {}),
        });
      }
      // Бар у стойки
      for (let i = 0; i < (today ? busyHours + 2 : weekend ? 22 : 14); i++) {
        const at = today ? recent() : day0 + k.int(12 * 60, 23 * 60 + 50) * 60_000;
        if (at > until) continue;
        const items = Array.from({ length: k.int(1, 2) }, () => {
          const p = k.pick(products);
          return { productId: p.id, name: p.name, price: p.price, qty: k.int(1, 2) };
        });
        const total = items.reduce((a, x) => a + x.price * x.qty, 0);
        const viaCard = k.chance(0.2);
        if (viaCard) card += total;
        else cash += total;
        sales.push({ extId: randomUUID(), at: iso(at), operator, pcName: k.chance(0.4) ? k.pick(pcs).name : '', guestName: '', items, total, cash: viaCard ? 0 : total, card: viaCard ? total : 0, other: 0, balance: 0 });
      }
      for (let i = 0; i < sessions.length; i += 200) await app('POST', '/sessions', { sessions: sessions.slice(i, i + 200) });
      if (topups.length) await app('POST', '/topups', { topups });
      if (sales.length) await app('POST', '/bar-sales', { sales });
      // Смена кассы: с 10:00 до 02:00, изредка недостача
      if (d > 0) {
        const short = k.chance(0.12) ? k.pick([5_000, 10_000]) : 0;
        const expected = 300_000 + cash;
        await app('POST', '/shifts', {
          shifts: [{ extId: randomUUID(), openedAt: iso(day0 + 10 * 3_600_000), closedAt: iso(Math.min(until, day0 + 26 * 3_600_000)), openedBy: operator, closedBy: operator, cashStart: 300_000, cashExpected: expected, cashCounted: expected - short, discrepancy: -short, cashNet: cash, cardNet: card, otherNet: 0, refunds: 0, sessions: sessions.length, topups: topups.reduce<number>((a, t) => a + (t as { amount: number }).amount, 0), payouts: 0, fromBalance, bonuses: 0, note: short ? 'не хватает' : '' }],
        });
      }
      k.progress((DAYS - d + 1) / (DAYS + 2));
    }
    // Сейчас: касса на связи, часть компьютеров занята, балансы гостей и цены — как у настоящей кассы
    await app('POST', '/heartbeat', {
      version: '1.4.0',
      pcs: pcs.map((p, i) => ({ extId: p.extId, status: i % 3 === 0 ? 'busy' : i === 7 ? 'service' : 'free' })),
      guests: guests.map((g) => ({ extId: g.extId, balance: g.balance })),
      prices: { tariffs: ZONES.map((z) => ({ zone: z.zone, hourlyRate: z.rate, bands: [] })), packages: [] },
    });
  },
  // Настоящая касса отмечается раз в минуту; у демо её нет — без этого через две минуты зал «пропал бы со связи»
  async tick(businessIds) {
    await query('UPDATE club_apps SET last_seen_at = now() WHERE business_id = ANY($1) AND token_hash IS NOT NULL AND revoked_at IS NULL', [businessIds]);
  },
};
