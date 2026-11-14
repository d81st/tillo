import { AgentHub } from './agents.js';
import { Db } from './db.js';
import { Hall, type PcView } from './hall.js';
import { SimPc } from './sim.js';

/**
 * Демонстрация без единого настоящего компьютера: зал на 40 имитированных ПК проживает вечер за секунду.
 * Часы подставные, связь настоящая (WebSocket). Запуск: npm run demo
 */

const MIN = 60_000;
const TZ = 300;
const clock = { t: Date.UTC(2026, 10, 16, 19, 0) - TZ * MIN };
const hhmm = (ms: number) => new Date(ms + TZ * MIN).toISOString().slice(11, 16);
const money = (n: number) => `${n.toLocaleString('ru-RU')} сум`;

const db = new Db(':memory:');
const hall = new Hall(db, { now: () => clock.t, tzOffsetMin: TZ });
const hub = new AgentHub(hall, { ackTimeoutMs: 500 });
const port = await hub.listen(0, '127.0.0.1');
const url = `ws://127.0.0.1:${port}/agent`;

hall.setClubName('Arena');
hall.openShift({ cashStart: 200_000, operator: 'Администратор' });
// Общий зал: днём 10 000, вечером 12 000, ночью 7 000. VIP — 20 000 в любое время
hall.setTariff({ hourlyRate: 10_000, bands: [{ from: 18 * 60, to: 23 * 60, hourlyRate: 12_000 }, { from: 23 * 60, to: 8 * 60, hourlyRate: 7_000 }] });
hall.setTariff({ zone: 'VIP', hourlyRate: 20_000 });
const night = hall.savePackage({ name: 'Ночь до 08:00', zone: '', minutes: null, untilMinute: 8 * 60, price: 35_000, saleFrom: 22 * 60, saleTo: 3 * 60 });

const pcs: Array<{ id: number; sim: SimPc }> = [];
for (let i = 1; i <= 40; i++) {
  const { id, code } = hall.addPc(i <= 30 ? { name: `ПК ${i}`, zone: 'Общий' } : { name: `VIP ${i - 30}`, zone: 'VIP' });
  const sim = new SimPc(url, { now: () => clock.t });
  await sim.pair(code);
  pcs.push({ id, sim });
}

function show(title: string) {
  const list: PcView[] = hall.snapshot();
  const count = (st: PcView['status']) => list.filter((p) => p.status === st).length;
  console.log(`\n${hhmm(clock.t)}  ${title}`);
  // «Не на связи» — отдельно от статуса: гость может играть на компьютере, который касса сейчас не видит
  console.log(`       свободно ${count('free')} · занято ${count('busy')} · пауза ${count('paused')} · обслуживание ${count('service')} · не на связи ${list.filter((p) => !p.online).length}`);
  const mark: Record<PcView['status'], string> = { free: '·', busy: '■', paused: '‖', service: '✕', offline: '?' };
  console.log(`       ${list.map((p) => (p.status === 'busy' && !p.online ? '!' : mark[p.status])).join(' ')}`);
  console.log('       (· свободен  ■ занят  ‖ пауза  ✕ обслуживание  ? не на связи  ! занят, но не на связи)');
}

show('Зал открыт: 40 компьютеров подключены кодом');

// 19:00 — пришли 25 гостей: кто на час, кто на два, VIP — на сумму
let cash = 0;
for (let i = 0; i < 25; i++) {
  const p = pcs[i < 20 ? i : 10 + i];
  const zone = i < 20 ? 'Общий' : 'VIP';
  const purchase = i < 20 ? { mode: 'time' as const, minutes: i % 2 ? 120 : 60 } : { mode: 'amount' as const, amount: 30_000 };
  const q = hall.quote(zone, purchase);
  await hall.startSession({ pcId: p.id, guestName: `Гость ${i + 1}`, purchase, payment: { cash: q.amount } });
  cash += q.amount;
}
show(`Сели 25 гостей, в кассе ${money(cash)}`);

// 19:20 — один ушёл раньше, одному поставили паузу, один компьютер на обслуживании, у одного «выдернули кабель»
clock.t += 20 * MIN;
const first = hall.snapshot()[0].session!;
const early = await hall.stopSession(first.id, { refundTo: 'cash' });
cash -= early.refund;
await hall.pauseSession(hall.snapshot()[1].session!.id);
hall.setService(pcs[39].id, true);
pcs[5].sim.close();
await new Promise((r) => setTimeout(r, 100));
show(`Гость 1 ушёл через 20 минут: взяли ${money(early.charge ?? 0)}, вернули ${money(early.refund)}`);

// 20:00 — у купивших час время вышло
clock.t = clock.t + 40 * MIN + 1000;
const out = hall.tick();
await new Promise((r) => setTimeout(r, 100));
show(`Час прошёл: время вышло у ${out.length} гостей, их компьютеры закрылись`);
console.log(`       ПК 6 был без связи и доиграл сам: экран ${pcs[5].sim.locked ? 'закрыт' : 'открыт'} (купил два часа — играет дальше)`);

// 22:10 — ночной пакет
clock.t = Date.UTC(2026, 10, 16, 22, 10) - TZ * MIN;
hall.tick();
await hall.resumeSession(hall.snapshot()[1].session!.id);
const n = await hall.startSession({ pcId: pcs[2].id, guestName: 'Ночной гость', purchase: { mode: 'package', packageId: night }, payment: { card: 35_000 } });
show(`Продан пакет «Ночь до 08:00»: ${n.plannedMinutes} минут за ${money(n.paid)}`);

const done = db.get<{ n: number; total: number }>(`SELECT COUNT(*) AS n, COALESCE(SUM(charge), 0) AS total FROM sessions WHERE status = 'done'`)!;
console.log(`\nИтог вечера: закрыто сессий ${done.n} на ${money(done.total)}; записей в журнале ${hall.events(1000).length}`);
const shift = hall.closeShift({ cashCounted: hall.currentShift()!.cashExpected, operator: 'Администратор' });
console.log(`Смена сдана: наличными ${money(shift.cash.net)} (продажи ${money(shift.cash.sales)}, возвраты ${money(shift.cash.refunds)}), картой ${money(shift.card.net)}; в кассе должно быть ${money(shift.cashExpected)}, расхождение ${money(shift.discrepancy ?? 0)}`);

for (const p of pcs) p.sim.close();
await hub.close();
db.close();
