import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { AgentHub } from './agents.js';
import { Db } from './db.js';
import { Hall, HallError, type HallOptions } from './hall.js';
import { SimPc } from './sim.js';

/** Экран компьютера сходится с кассой, даже если компьютер ошибся, не ответил вовремя или его диск склонировали (учебник, глава 49) */

const hour = { purchase: { mode: 'time' as const, minutes: 60 }, payment: { cash: 12_000 } };
const closers: Array<() => unknown> = [];
after(async () => {
  for (const c of closers) await c();
});

async function setup(opts: HallOptions = {}) {
  const db = new Db(':memory:');
  const hall = new Hall(db, { tzOffsetMin: 300, ...opts });
  hall.setTariff({ hourlyRate: 12_000 });
  hall.openShift({ cashStart: 0, operator: 'Кассир' });
  const hub = new AgentHub(hall, { ackTimeoutMs: 150, pingMs: 100 });
  const url = `ws://127.0.0.1:${await hub.listen(0, '127.0.0.1')}/agent`;
  const { id, code } = hall.addPc({ name: 'ПК 1', mac: 'AA:BB:CC:DD:EE:01' });
  const sim = new SimPc(url, { machine: 'PC-1' });
  await sim.pair(code);
  closers.push(() => sim.close(), () => hub.close());
  return { hall, hub, url, id, sim };
}

test('цены поменяли, пока компьютер отвечал на старт: гость с оплаченным временем не остаётся перед закрытым экраном', async () => {
  const { hall, id, sim } = await setup();
  const starting = hall.startSession({ pcId: id, ...hour });
  hall.setTariff({ zone: 'VIP', hourlyRate: 20_000 });
  assert.equal((await starting).status, 'active');
  await sim.until(() => !sim.locked);
});

test('компьютер отказал или промолчал при завершении: касса повторяет, пока экран не закроется', async () => {
  for (const mode of ['refuse', 'silent'] as const) {
    const { hall, id, sim } = await setup();
    const s = await hall.startSession({ pcId: id, ...hour });
    sim.ackMode = mode;
    await hall.stopSession(s.id);
    assert.equal(sim.locked, false);
    sim.ackMode = 'ok';
    await sim.until(() => sim.locked);
    // Подтвердил — больше не повторяем
    const seen = sim.history.length;
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(sim.history.length, seen);
  }
});

test('диск склонировали вместе с ключом: второй компьютер просят о своём коде, первый играет дальше', async () => {
  const { hall, hub, url, id, sim } = await setup();
  await hall.startSession({ pcId: id, ...hour });
  const clone = new SimPc(url, { machine: 'PC-2' });
  await assert.rejects(clone.connect(sim.key), /BAD_KEY/);
  assert.match(clone.lastError!.message, /диск скопирован/);
  assert.deepEqual([sim.connected, sim.locked, hub.isOnline(id)], [true, false, true]);
  assert.equal(hall.events().filter((e) => e.kind === 'pc.clone').length, 1);
  // Тот же компьютер переподключается как обычно; переименованный — когда прежнего на связи нет
  const same = new SimPc(url, { machine: 'PC-1' });
  await same.connect(sim.key);
  same.close();
  for (let i = 0; hub.isOnline(id) && i < 100; i++) await new Promise((r) => setTimeout(r, 10));
  const renamed = new SimPc(url, { machine: 'VIP-1' });
  await renamed.connect(sim.key);
  renamed.close();
});

test('включение по сети: пакет никуда не ушёл — касса так и говорит', async () => {
  const { hall, id } = await setup({ wake: async () => 0 });
  await assert.rejects(hall.wakePc(id), (e: HallError) => e.code === 'WAKE_FAILED');
});
