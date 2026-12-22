import type { DemoKit, DemoScenario } from '@hub/kit';

/**
 * Демо игрового клуба для переговоров (учебник, глава 34): PlayStation и бильярд, бар, постоянные гости, долги,
 * смены за месяц. Всё делается функциями кассира — те же суммы в отчётах, смене, долгах и журнале, что у настоящего клуба.
 */

const STATIONS = [
  { name: 'PS5 №1', zone: 'PlayStation', hourlyRate: 30_000, icon: 'gamepad', specs: 'PS5, 2 джойстика, 55"' },
  { name: 'PS5 №2', zone: 'PlayStation', hourlyRate: 30_000, icon: 'gamepad', specs: 'PS5, 2 джойстика, 55"' },
  { name: 'PS5 VIP-1', zone: 'VIP', hourlyRate: 45_000, icon: 'gamepad', specs: 'PS5, 4 джойстика, 75", диван' },
  { name: 'PS5 VIP-2', zone: 'VIP', hourlyRate: 45_000, icon: 'gamepad', specs: 'PS5, 4 джойстика, 75", диван' },
  { name: 'Бильярд 1', zone: 'Бильярд', hourlyRate: 50_000, icon: 'billiard', specs: 'Русский, 12 футов' },
  { name: 'Бильярд 2', zone: 'Бильярд', hourlyRate: 50_000, icon: 'billiard', specs: 'Русский, 12 футов' },
  { name: 'Пул', zone: 'Бильярд', hourlyRate: 40_000, icon: 'billiard', specs: 'Американский пул, 9 футов' },
] as const;

const PRODUCTS = [
  { name: 'Coca-Cola 0,5', price: 10_000, costPrice: 6_500, category: 'Напитки' },
  { name: 'Pepsi 0,5', price: 9_000, costPrice: 6_000, category: 'Напитки' },
  { name: 'Fanta 0,5', price: 9_000, costPrice: 6_000, category: 'Напитки' },
  { name: 'Flash энергетик', price: 12_000, costPrice: 8_000, category: 'Напитки' },
  { name: 'Вода Hydrolife 0,5', price: 4_000, costPrice: 2_000, category: 'Напитки' },
  { name: 'Чай зелёный (чайник)', price: 8_000, costPrice: 1_500, category: 'Горячее' },
  { name: 'Кофе американо', price: 15_000, costPrice: 4_000, category: 'Горячее' },
  { name: "Чипсы Lay's", price: 15_000, costPrice: 10_000, category: 'Снеки' },
  { name: 'Сухарики', price: 6_000, costPrice: 3_500, category: 'Снеки' },
  { name: 'Snickers', price: 9_000, costPrice: 6_000, category: 'Снеки' },
  { name: 'Хот-дог', price: 18_000, costPrice: 8_000, category: 'Еда' },
  { name: 'Самса', price: 7_000, costPrice: 3_500, category: 'Еда' },
] as const;

const GUESTS = [
  'Азиз', 'Бехзод', 'Жасур', 'Санжар', 'Отабек', 'Шахзод', 'Дильшод', 'Улугбек', 'Тимур', 'Рустам',
  'Фарход', 'Шерзод', 'Бобур', 'Достон', 'Акмаль', 'Нодир', 'Сардор', 'Ислом', 'Камрон', 'Мирзо',
] as const;

/** Когда в клубе играют: часы закрытия сессий за день и сколько сессий в будний и в выходной */
const SLOTS = ['13:40', '15:10', '16:30', '17:50', '19:10', '20:30', '21:40', '22:50', '23:40'] as const;
const BUSY = [0.4, 0.5, 0.7, 1, 1.4, 1.6, 1.5, 1.2, 0.7] as const;

const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

interface Ctx {
  stations: Array<{ id: number; hourlyRate: number; billiard: boolean }>;
  products: Array<{ id: number; price: number }>;
  customers: number[];
  debtors: Set<number>;
}

/** Одна сессия: старт, время игры, иногда бар на стол, оплата наличными или картой (изредка частью в долг) */
async function playSession(k: DemoKit, c: Ctx, station: Ctx['stations'][number], close: boolean, maxMinutes = 240) {
  const withGuest = k.chance(0.45);
  const customerId = withGuest ? k.pick(c.customers) : undefined;
  const s = await k.fn<{ id: number }>('cashier', 'club/sessions/start', { stationId: station.id, customerId, playersCount: station.billiard ? 2 : k.int(1, 4) });
  // Не раньше открытия смены: сколько прошло от открытия до этого часа — столько самое большее
  const minutes = Math.max(15, Math.min(maxMinutes, station.billiard ? k.int(55, 150) : k.int(40, 190)));
  await k.sql(`UPDATE sessions SET started_at = now() - make_interval(mins => $3) WHERE business_id = $1 AND id = $2`, [s.id, minutes]);
  if (k.chance(0.55)) {
    const items = Array.from({ length: k.int(1, 3) }, () => ({ productId: k.pick(c.products).id, qty: k.int(1, 3) }));
    await k.fn('cashier', 'sales/create', { items, ref: { type: 'session', id: s.id } });
  }
  if (!close) return;
  // Постоянный гость иногда не доплачивает — остаток в долг (так и появляются должники)
  if (customerId && !c.debtors.has(customerId) && k.chance(0.07)) {
    // Долг оформляет администратор: у кассира по умолчанию такого права нет. В пределах лимита клиента (50 000)
    const preview = await k.fn<{ remainingToPay: number }>('admin', 'club/sessions/preview', { id: s.id });
    const debt = Math.min(40_000, Math.floor(preview.remainingToPay / 2 / 1000) * 1000);
    const part = preview.remainingToPay - debt;
    await k.fn('admin', 'club/sessions/close', {
      id: s.id,
      settlement: { payments: part > 0 ? [{ method: 'cash', amount: part }] : [], debt: { customerId, reason: 'Доплатит на неделе' } },
    });
    c.debtors.add(customerId);
    return;
  }
  await k.fn('cashier', 'club/sessions/close', { id: s.id, payRest: k.chance(0.32) ? 'card' : 'cash' });
}

/** Покупка у стойки бара — сразу оплачена */
async function barSale(k: DemoKit, c: Ctx) {
  const items = Array.from({ length: k.int(1, 2) }, () => {
    const p = k.pick(c.products);
    return { productId: p.id, qty: k.int(1, 2), price: p.price };
  });
  const total = items.reduce((a, i) => a + i.price * i.qty, 0);
  await k.fn('cashier', 'sales/create', {
    items: items.map(({ productId, qty }) => ({ productId, qty })),
    settlement: { payments: [{ method: k.chance(0.25) ? 'card' : 'cash', amount: total }] },
  });
}

async function closeShift(k: DemoKit) {
  const cur = await k.fn<{ shift: { expectedCash: number } | null }>('admin', 'shifts/current', {});
  const expected = cur.shift?.expectedCash ?? 0;
  // Изредка недостача — как в жизни; смена показывает расхождение
  const short = k.chance(0.12) ? k.pick([2_000, 5_000, 10_000]) : 0;
  // Ревизия бара при сдаче: по факту — как в системе, изредка одной бутылки не хватает
  const products = await k.fn<Array<{ id: number; stockQty: number; trackStock: boolean }>>('admin', 'products/list', {});
  const missing = k.chance(0.15) ? k.pick(products.filter((p) => p.trackStock && p.stockQty > 0))?.id : undefined;
  const barCount = products.filter((p) => p.trackStock).map((p) => ({ productId: p.id, actual: Math.max(0, p.stockQty - (p.id === missing ? 1 : 0)) }));
  await k.fn('admin', 'shifts/close', { cashActual: Math.max(0, expected - short), note: short ? 'Пересчитали дважды' : '', barCount });
}

async function day(k: DemoKit, c: Ctx, daysAgo: number, weekend: boolean) {
  await k.at(daysAgo, '12:00', () => k.fn('cashier', 'shifts/open', { cashStart: 200_000 }));
  for (let i = 0; i < SLOTS.length; i++) {
    await k.at(daysAgo, SLOTS[i], async () => {
      const n = Math.round(BUSY[i] * (weekend ? 1.6 : 1) * (0.6 + k.int(0, 8) / 10));
      const sinceOpen = toMinutes(SLOTS[i]) - toMinutes('12:00') - 5;
      for (let j = 0; j < Math.min(n, c.stations.length); j++) await playSession(k, c, c.stations[(i + j) % c.stations.length], true, sinceOpen);
      for (let j = 0; j < k.int(0, weekend ? 3 : 2); j++) await barSale(k, c);
    });
  }
  // Должники возвращают долг — частями
  if (c.debtors.size && k.chance(0.35)) {
    const who = k.pick([...c.debtors]);
    await k.at(daysAgo, '18:20', async () => {
      const list = await k.fn<{ rows: Array<{ customerId: number; remaining: number }> }>('admin', 'debts/debtors', {});
      const due = list.rows.find((x) => x.customerId === who)?.remaining ?? 0;
      if (due >= 1000) {
        await k.fn('admin', 'debts/pay', { id: who, amount: Math.min(due, Math.ceil(due / 2 / 1000) * 1000), method: 'cash' });
        if (due <= 20_000) c.debtors.delete(who);
      }
    });
  }
  // Расходы: закупка бара раз в несколько дней, свет и интернет, аренда в начале месяца
  if (daysAgo % 4 === 1) await k.at(daysAgo, '12:30', () => k.fn('admin', 'expenses/create', { amount: k.int(6, 12) * 100_000, category: 'purchase', paymentMethod: 'cash', comment: 'Закупка бара: напитки и снеки' }));
  if (daysAgo % 10 === 3) await k.at(daysAgo, '13:00', () => k.fn('admin', 'expenses/create', { amount: 850_000, category: 'utilities', paymentMethod: 'card', comment: 'Свет и интернет' }));
  // Аренда — первого числа, чтобы она была в «Этом месяце»; в первых числах — ещё и в прошлом
  if (daysAgo === k.dayOfMonth() - 1 || daysAgo === 28) await k.at(daysAgo, '11:30', () => k.fn('admin', 'expenses/create', { amount: 12_000_000, category: 'rent', paymentMethod: 'card', comment: 'Аренда помещения' }));
  await k.at(daysAgo, '23:55', () => closeShift(k));
  // Утром владелец принимает вчерашнюю смену и утверждает погашения долгов; последние два дня — ещё ждут его
  if (daysAgo >= 3) {
    await k.at(daysAgo - 1, '10:15', async () => {
      const [last] = await k.fn<Array<{ id: number; status: string }>>('owner', 'shifts/list', { limit: 1 });
      if (last?.status === 'closed') await k.fn('owner', 'shifts/confirm', { id: last.id });
      const open = await k.fn<{ rows: Array<{ paymentId: number }> }>('owner', 'debts/approvals', { status: 'open' });
      if (open.rows.length) await k.fn('owner', 'debts/approve', { paymentIds: open.rows.map((r) => r.paymentId) });
    });
  }
}

export const clubDemo: DemoScenario = {
  kind: 'game_club',
  title: 'Игровой клуб: PlayStation и бильярд',
  businessName: 'Arena (демо)',
  industry: 'game_club',
  modules: ['stations', 'bookings', 'bar', 'shifts', 'expenses', 'debts'],
  async build(k) {
    const c: Ctx = { stations: [], products: [], customers: [], debtors: new Set() };
    const DAYS = k.days;
    // Месяц назад: клуб заводит точки, бар и постоянных гостей
    await k.at(DAYS + 1, '11:00', async () => {
      for (const [i, s] of STATIONS.entries()) {
        const r = await k.fn<{ id: number }>('owner', 'club/stations/save', { ...s, sortOrder: i });
        c.stations.push({ id: r.id, hourlyRate: s.hourlyRate, billiard: s.icon === 'billiard' });
      }
      for (const p of PRODUCTS) {
        const r = await k.fn<{ id: number }>('owner', 'products/save', { ...p, stockQty: k.int(200, 260), trackStock: true });
        c.products.push({ id: r.id, price: p.price });
      }
      for (const [i, name] of GUESTS.entries()) {
        const r = await k.fn<{ id: number }>('admin', 'customers/create', { name, phone: `+998900000${String(i + 1).padStart(3, '0')}`, consent: true });
        c.customers.push(r.id);
      }
    });
    const weekday = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).getDay();
    for (let d = DAYS; d >= 1; d--) {
      const wd = weekday(d);
      await day(k, c, d, wd === 0 || wd === 5 || wd === 6);
      k.progress((DAYS - d + 1) / (DAYS + 1));
    }
    // Сегодня — до текущего часа: смена открыта с полудня (или полтора часа назад, если сейчас утро),
    // несколько сессий уже оплачено, часть точек занята прямо сейчас
    const now = k.nowMinutes();
    const open = now >= toMinutes('13:30') ? toMinutes('12:00') : Math.max(0, now - 90);
    await k.at(0, hhmm(open), () => k.fn('cashier', 'shifts/open', { cashStart: 200_000 }));
    for (const slot of [0.35, 0.65, 0.9].map((f) => Math.round(open + (now - open) * f))) {
      await k.at(0, hhmm(slot), async () => {
        for (let j = 0; j < 2; j++) await playSession(k, c, c.stations[k.int(0, c.stations.length - 1)], true, Math.max(15, slot - open - 5));
        await barSale(k, c);
      });
    }
    for (const s of [c.stations[0], c.stations[2], c.stations[4]]) await playSession(k, c, s, false, Math.max(15, now - open - 5));
    // Брони: на сегодняшний вечер (если он впереди) и на завтра
    const midnight = Date.now() - now * 60_000;
    const book = (day: number, hour: number, station: number, guest: number, note = '') =>
      k.fn('cashier', 'club/bookings/save', {
        stationId: c.stations[station].id, customerId: c.customers[guest], startsAt: new Date(Math.floor((midnight + (day * 24 + hour) * 3_600_000) / 60_000) * 60_000).toISOString(), minutes: 120, note,
      });
    if (now > toMinutes('10:00') && now < toMinutes('17:30')) {
      await book(0, 19, 3, 5, 'День рождения, 6 человек');
      await book(0, 20, 5, 8);
    }
    await book(1, 18, 2, 1);
    await book(1, 19, 4, 11, 'Просили стол у окна');
    await book(1, 21, 3, 14);
    // Записаны в течение дня, а не все в одну минуту
    for (const [t, where] of [['bookings', ''], ['audit_log', "AND entity = 'booking'"]] as const) {
      await k.sql(
        `UPDATE ${t} SET created_at = now() - make_interval(mins => x.n * $2) FROM (SELECT id, (row_number() OVER (ORDER BY id DESC))::int AS n FROM ${t} WHERE business_id = $1 ${where}) x WHERE ${t}.business_id = $1 AND ${t}.id = x.id`,
        [Math.max(1, Math.min(23, Math.floor(now / 6)))],
      );
    }
  },
};
