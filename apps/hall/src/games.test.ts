import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AgentHub } from './agents.js';
import { Db } from './db.js';
import { HallError } from './errors.js';
import { Hall } from './hall.js';
import { SimPc } from './sim.js';

/** Список игр: справочник в кассе, игры своей зоны — на компьютер, компьютер сообщает установленное и найденное сам */

const until = async (cond: () => boolean, ms = 2000) => {
  for (let t = 0; t < ms && !cond(); t += 20) await new Promise((r) => setTimeout(r, 20));
  assert.ok(cond(), 'не дождались');
};

test('справочник игр: проверка запуска, без повторов, зоны', () => {
  const hall = new Hall(new Db(':memory:'));
  const bad = (i: Parameters<Hall['addGame']>[0]) => assert.throws(() => hall.addGame(i, 'Админ'), (e: HallError) => e.code === 'VALIDATION');
  bad({ name: 'CS2', kind: 'steam', launch: 'cs2' });
  bad({ name: 'Игра', kind: 'exe', launch: 'game.exe' });
  bad({ name: ' ', kind: 'steam', launch: '730' });
  const cs = hall.addGame({ name: 'Counter-Strike 2', category: 'Шутеры', kind: 'steam', launch: '730' }, 'Админ');
  assert.throws(() => hall.addGame({ name: 'CS', kind: 'steam', launch: '730' }, 'Админ'), (e: HallError) => e.code === 'DUPLICATE');
  const mc = hall.addGame({ name: 'Minecraft', kind: 'exe', launch: 'C:\\Games\\Minecraft\\Minecraft.exe', args: '--fullscreen', zones: ['VIP', 'VIP', ' '] }, 'Админ');
  assert.deepEqual(mc.zones, ['VIP']);
  const vip = hall.addPc({ name: 'VIP 1', zone: 'VIP' });
  const common = hall.addPc({ name: 'ПК 1', zone: '' });
  // По жанру, потом по названию: без жанра — первыми
  assert.deepEqual(hall.stateFor(vip.id).games.map((g) => g.name), ['Minecraft', 'Counter-Strike 2']);
  assert.deepEqual(hall.stateFor(common.id).games.map((g) => g.id), [cs.id], 'игра зоны VIP в общем зале не видна');

  hall.updateGame(mc.id, { name: 'Minecraft', kind: 'exe', launch: 'C:\\Games\\Minecraft\\Minecraft.exe' }, 'Админ');
  assert.equal(hall.stateFor(common.id).games.length, 2, 'без зон — везде');
  hall.removeGame(cs.id, 'Админ');
  assert.deepEqual(hall.games.list().map((g) => g.name), ['Minecraft']);
  // Удалённую можно добавить снова
  hall.addGame({ name: 'Counter-Strike 2', kind: 'steam', launch: '730' }, 'Админ');
  assert.ok(hall.events(10).some((e) => e.kind === 'game.remove'));
});

test('компьютер получает список сразу и сообщает, что установлено и что нашёл сам', async () => {
  const hall = new Hall(new Db(':memory:'));
  const hub = new AgentHub(hall, { ackTimeoutMs: 250, pingMs: 60_000, helloTimeoutMs: 1000 });
  const port = await hub.listen(0, '127.0.0.1');
  try {
    const pc = hall.addPc({ name: 'ПК 1', zone: '' });
    const sim = new SimPc(`ws://127.0.0.1:${port}/agent`, { net: 'cable' });
    await sim.pair(pc.code);
    await until(() => hub.gamesOf(pc.id) !== null);
    assert.deepEqual(hub.gamesOf(pc.id)!.installed, []);
    assert.equal(hub.gamesOf(pc.id)!.found.length, 3);

    const cs = hall.addGame({ name: 'Counter-Strike 2', kind: 'steam', launch: '730' }, 'Админ');
    hall.addGame({ name: 'PUBG', kind: 'steam', launch: '578080' }, 'Админ');
    await until(() => (hub.gamesOf(pc.id)?.installed.length ?? 0) === 1);
    assert.deepEqual(hub.gamesOf(pc.id)!.installed, [cs.id], 'PUBG на этом ПК не установлен');
    assert.equal(sim.state?.games.length, 2);
    sim.close();
  } finally {
    await hub.close();
  }
});

test('какие игры запускают: по дням клуба (Ташкент), всего и на скольких ПК; запуск без связи — его временем', async () => {
  const clock = { t: Date.UTC(2026, 10, 28, 15, 0) }; // 20:00 по Ташкенту
  const hall = new Hall(new Db(':memory:'), { now: () => clock.t, tzOffsetMin: 300 });
  const hub = new AgentHub(hall, { ackTimeoutMs: 250, pingMs: 60_000, helloTimeoutMs: 1000 });
  const port = await hub.listen(0, '127.0.0.1');
  try {
    const cs = hall.addGame({ name: 'Counter-Strike 2', kind: 'steam', launch: '730' }, 'Админ');
    const dota = hall.addGame({ name: 'Dota 2', kind: 'steam', launch: '570' }, 'Админ');
    const a = hall.addPc({ name: 'ПК 1', zone: '' });
    const b = hall.addPc({ name: 'ПК 2', zone: '' });
    const simA = new SimPc(`ws://127.0.0.1:${port}/agent`, { net: 'cable' });
    const simB = new SimPc(`ws://127.0.0.1:${port}/agent`, { net: 'cable' });
    await simA.pair(a.code);
    await simB.pair(b.code);
    const HOUR = 3_600_000;
    simA.sendRaw(JSON.stringify({ t: 'launch', gameId: cs.id }));
    simB.sendRaw(JSON.stringify({ t: 'launch', gameId: cs.id }));
    simA.sendRaw(JSON.stringify({ t: 'launch', gameId: dota.id }));
    // Вчера в 23:30 по Ташкенту — пришло только сейчас (связи не было)
    simA.sendRaw(JSON.stringify({ t: 'launch', gameId: cs.id, at: Date.UTC(2026, 10, 27, 18, 30) }));
    // Из будущего и чужая игра — не ломают отчёт
    simA.sendRaw(JSON.stringify({ t: 'launch', gameId: dota.id, at: clock.t + 10 * HOUR }));
    simA.sendRaw(JSON.stringify({ t: 'launch', gameId: 999 }));
    await until(() => hall.games.stats(7, clock.t, 300).games.reduce((n, g) => n + g.total, 0) === 5);
    const s = hall.games.stats(7, clock.t, 300);
    assert.equal(s.days.at(-1), '2026-11-28');
    assert.equal(s.days.length, 7);
    const csRow = s.games[0];
    assert.deepEqual([csRow.name, csRow.total, csRow.pcs, csRow.byDay.at(-1), csRow.byDay.at(-2)], ['Counter-Strike 2', 3, 2, 2, 1]);
    assert.deepEqual(s.games[1].byDay.at(-1), 2, 'запуск «из будущего» засчитан сейчас');
    // Через неделю старые запуски не видны
    assert.equal(hall.games.stats(7, clock.t + 8 * 24 * HOUR, 300).games.length, 0);
    simA.close();
    simB.close();
  } finally {
    await hub.close();
  }
});

test('запуск только из списка: настройка уходит на ПК, закрытое компьютером видно в кассе, в журнал — не чаще раза в минуту', async () => {
  const clock = { t: Date.UTC(2026, 10, 28, 15, 0) };
  const hall = new Hall(new Db(':memory:'), { now: () => clock.t, tzOffsetMin: 300 });
  const hub = new AgentHub(hall, { ackTimeoutMs: 250, pingMs: 60_000, helloTimeoutMs: 1000 });
  const port = await hub.listen(0, '127.0.0.1');
  try {
    assert.deepEqual(hall.appsControl, { allowOnly: false, allowedApps: [] });
    assert.throws(() => hall.setAppsControl({ allowedApps: ['chrome.exe'] }, 'Админ'), (e: HallError) => e.code === 'VALIDATION');
    const pc = hall.addPc({ name: 'ПК 1', zone: '' });
    const sim = new SimPc(`ws://127.0.0.1:${port}/agent`, { net: 'cable' });
    await sim.pair(pc.code);
    hall.setAppsControl({ allowOnly: true, allowedApps: ['C:\\Program Files\\Google\\Chrome\\Application\\', 'C:\\Program Files\\Google\\Chrome\\Application'] }, 'Админ');
    await sim.until(() => sim.state?.allowOnly === true);
    assert.deepEqual(sim.state?.allowedApps, ['C:\\Program Files\\Google\\Chrome\\Application'], 'без повторов и косой черты в конце');

    for (let i = 0; i < 3; i++) sim.sendRaw(JSON.stringify({ t: 'blocked', name: 'hack', path: 'D:\\Downloads\\hack.exe' }));
    await until(() => hub.blockedOn(pc.id)[0]?.count === 3);
    assert.equal(hall.events(10).filter((e) => e.kind === 'pc.blocked').length, 1);
    sim.close();
  } finally {
    await hub.close();
  }
});
