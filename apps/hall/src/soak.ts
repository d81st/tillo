import { statSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentHub } from './agents.js';
import { Db } from './db.js';
import { Hall, type Purchase } from './hall.js';
import { SimPc } from './sim.js';

/**
 * Длинная работа зала на 40 имитированных ПК: SOAK_HOURS часов клуба (по умолчанию 8) проходят быстро — подставные часы идут
 * на одну минуту каждые SOAK_STEP_MS (по умолчанию 1 с), связь с имитаторами настоящая (WebSocket, подтверждения, пинги).
 * В каждую «минуту»: приходят и уходят гости (вечером больше), паузы, продления, бар, баланс гостей, обход закрытия времени.
 * Каждые 30 «минут» — замер памяти и размера базы; в конце — сдача смены и сверка денег по двум независимым подсчётам.
 * Запуск: SOAK_HOURS=8 npm run soak
 */

const MIN = 60_000;
const TZ = 300;
const hours = Number(process.env.SOAK_HOURS ?? 8);
const stepMs = Number(process.env.SOAK_STEP_MS ?? 1000);
const clock = { t: Date.UTC(2026, 10, 16, 14, 0) - TZ * MIN };
const dir = mkdtempSync(join(tmpdir(), 'tillo-soak-'));
const dbFile = join(dir, 'hall.db');
const db = new Db(dbFile);
const hall = new Hall(db, { now: () => clock.t, tzOffsetMin: TZ });
const hub = new AgentHub(hall, { ackTimeoutMs: 800 });
const port = await hub.listen(0, '127.0.0.1');
const url = `ws://127.0.0.1:${port}/agent`;
let seed = 12345;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];

hall.setClubName('Soak');
hall.openShift({ cashStart: 500_000, operator: 'Админ' });
hall.setTariff({ hourlyRate: 10_000, bands: [{ from: 18 * 60, to: 23 * 60, hourlyRate: 12_000 }] });
hall.setTariff({ zone: 'VIP', hourlyRate: 20_000 });
hall.bar.applyCatalog([
  { id: 1, name: 'Cola', price: 10_000, category: 'drink', trackStock: false, stock: 0 },
  { id: 2, name: 'Chips', price: 8_000, category: 'food', trackStock: false, stock: 0 },
  { id: 3, name: 'Water', price: 5_000, category: 'drink', trackStock: false, stock: 0 },
]);
const PRICE: Record<number, number> = { 1: 10_000, 2: 8_000, 3: 5_000 };
const guests = Array.from({ length: 30 }, (_, i) => hall.guests.add({ name: `Гость ${i + 1}`, login: `guest${i + 1}`, pin: '1234' }).id);
for (const g of guests) hall.topUpGuest(g, { payment: { cash: 100_000 } });

const pcs: Array<{ id: number; sim: SimPc }> = [];
for (let i = 1; i <= 40; i++) {
  const { id, code } = hall.addPc(i <= 30 ? { name: `ПК ${i}`, zone: 'Общий' } : { name: `VIP ${i - 30}`, zone: 'VIP' });
  const sim = new SimPc(url, { now: () => clock.t, net: 'cable' });
  await sim.pair(code);
  pcs.push({ id, sim });
}

const stats = { started: 0, extended: 0, stopped: 0, paused: 0, bar: 0, topups: 0, errors: 0 };
const samples: Array<{ virtualMin: number; rssMB: number; heapMB: number; dbKB: number; events: number; sessions: number }> = [];
const err = (e: unknown) => { stats.errors++; if (stats.errors <= 5) console.error('ошибка:', (e as Error).message); };

const sample = (m: number) => {
  const mem = process.memoryUsage();
  if (global.gc) global.gc();
  samples.push({
    virtualMin: m,
    rssMB: Math.round(mem.rss / 1e6),
    heapMB: Math.round(process.memoryUsage().heapUsed / 1e6),
    dbKB: Math.round(statSync(dbFile).size / 1000),
    events: db.get<{ n: number }>('SELECT COUNT(*) AS n FROM events')!.n,
    sessions: db.get<{ n: number }>('SELECT COUNT(*) AS n FROM sessions')!.n,
  });
  const s = samples[samples.length - 1];
  console.log(`+${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}  rss ${s.rssMB} МБ · heap ${s.heapMB} МБ · база ${s.dbKB} КБ · журнал ${s.events} · сессий ${s.sessions}`);
};

const total = hours * 60;
const t0 = Date.now();
sample(0);
for (let m = 1; m <= total; m++) {
  clock.t += MIN;
  const hour = new Date(clock.t + TZ * MIN).getUTCHours();
  const load = hour >= 19 && hour < 23 ? 0.5 : hour >= 14 && hour < 19 ? 0.2 : 0.1;
  try {
    for (const s of hall.tick()) void s;
  } catch (e) { err(e); }
  const snap = hall.snapshot();
  for (const p of snap) {
    try {
      if (p.status === 'free' && p.online && rnd() < load * 0.12) {
        const purchase: Purchase = rnd() < 0.6 ? { mode: 'time', minutes: pick([30, 60, 120]) } : { mode: 'amount', amount: pick([10_000, 20_000, 30_000]) };
        const q = hall.quote(p.zone, purchase);
        const g = rnd() < 0.3 ? pick(guests) : undefined;
        await hall.startSession({ pcId: p.id, guestName: `Г${m}`, ...(g ? { guestId: g } : {}), purchase, payment: g ? { balance: q.amount } : rnd() < 0.5 ? { cash: q.amount } : { card: q.amount } });
        stats.started++;
      } else if (p.status === 'busy' && p.session) {
        const r = rnd();
        if (r < 0.01) { await hall.extendSession(p.session.id, { purchase: { mode: 'time', minutes: 30 }, payment: { cash: hall.quoteExtend(p.session.id, { mode: 'time', minutes: 30 }).amount } }); stats.extended++; }
        else if (r < 0.02) { await hall.stopSession(p.session.id, { refundTo: 'cash' }); stats.stopped++; }
        else if (r < 0.025) { await hall.pauseSession(p.session.id); stats.paused++; }
        else if (r < 0.1) { const pid = pick([1, 2, 3]);
          const qty = 1 + Math.floor(rnd() * 2);
          hall.bar.sell({ items: [{ productId: pid, qty }], payment: { cash: PRICE[pid] * qty }, sessionId: p.session.id, operator: 'Касса' });
          stats.bar++; }
      } else if (p.status === 'paused' && p.session && rnd() < 0.2) {
        await hall.resumeSession(p.session.id);
      }
    } catch (e) {
      // Отказ кассы по делу (нет денег, занят) — не сбой; считаем только неожиданное
      if (!/HallError|VALIDATION|BUSY|NOT_/i.test(String((e as { code?: string }).code ?? e))) err(e);
    }
  }
  if (rnd() < 0.2) {
    try { hall.topUpGuest(pick(guests), { payment: { cash: 20_000 } }); stats.topups++; } catch (e) { err(e); }
  }
  if (m % 30 === 0) sample(m);
  const wait = stepMs - 0;
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
}
hall.tick();
sample(total);

// Сверка: деньги смены считаются в кассе и независимо — суммой строк журнала денег
const shift = hall.currentShift()!;
const sum = (kind: string, method: string) => db.get<{ n: number }>(`SELECT COALESCE(SUM(amount), 0) AS n FROM money WHERE shift_id = ? AND kind = ? AND method = ?`, shift.id, kind, method)!.n;
const cashNet = sum('sale', 'cash') + sum('refund', 'cash'); // возвраты в журнале денег — отрицательные строки
const ok = shift.cash.net === cashNet && shift.cashExpected === 500_000 + cashNet;
const closed = hall.closeShift({ cashCounted: shift.cashExpected, operator: 'Админ' });
console.log(`\nСмена сдана: наличные ${closed.cash.net}, карта ${closed.card.net}, расхождение ${closed.discrepancy}; сверка по журналу денег: ${ok ? 'сошлась' : 'НЕ СОШЛАСЬ'}`);
const online = pcs.filter((p) => hub.isOnline(p.id)).length;
const first = samples[1] ?? samples[0];
const last = samples[samples.length - 1];
console.log(`Итог: ${hours} ч клуба за ${Math.round((Date.now() - t0) / 1000)} с; ${JSON.stringify(stats)}; на связи ${online}/40`);
console.log(`Память: через час rss ${first.rssMB} МБ, heap ${first.heapMB} МБ → в конце rss ${last.rssMB} МБ, heap ${last.heapMB} МБ; база ${last.dbKB} КБ`);
for (const p of pcs) p.sim.close();
await hub.close();
db.close();
rmSync(dir, { recursive: true, force: true });
process.exit(ok && stats.errors === 0 && online === 40 ? 0 : 1);
