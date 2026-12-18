import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from './db.js';
import { Hall, type PcLink } from './hall.js';

/**
 * Отключение света: компьютеры погасли, а время в кассе идёт. Кассир ставит паузу всем, кто пропал со связи, —
 * с момента, когда компьютер пропал, а не когда кассир заметил. Кто на связи, того пауза не трогает.
 */

const MIN = 60_000;

test('пауза всем отключившимся: с момента пропажи, только кто без связи, продолжение возвращает минуты', async () => {
  const clock = { t: Date.UTC(2026, 10, 20, 15, 0) };
  const online = new Set<number>();
  const lost = new Map<number, number>();
  const link: PcLink = {
    isOnline: (id) => online.has(id),
    push: async () => true,
    drop: () => {},
    lostAt: (id) => (online.has(id) ? null : (lost.get(id) ?? null)),
  };
  const hall = new Hall(new Db(':memory:'), { now: () => clock.t, tzOffsetMin: 300 });
  hall.attach(link);
  hall.setTariff({ hourlyRate: 12_000 });
  hall.openShift({ cashStart: 0, operator: 'Дильшод' });
  const [a, b, c] = ['ПК 1', 'ПК 2', 'ПК 3'].map((name) => hall.addPc({ name, zone: '' }).id);
  for (const id of [a, b, c]) online.add(id);
  const s1 = await hall.startSession({ pcId: a, guestName: 'Тимур', purchase: { mode: 'time', minutes: 60 }, payment: { cash: 12_000 }, operator: 'Дильшод' });
  const s2 = await hall.startSession({ pcId: b, guestName: 'Бек', purchase: { mode: 'time', minutes: 60 }, payment: { cash: 12_000 }, operator: 'Дильшод' });
  const s3 = await hall.startSession({ pcId: c, guestName: 'Азиз', payment: {}, operator: 'Дильшод' });

  // Через 10 минут свет пропал у ПК 1 и ПК 3; ПК 2 — на ИБП, на связи
  clock.t += 10 * MIN;
  for (const id of [a, c]) {
    online.delete(id);
    lost.set(id, clock.t);
  }
  // Кассир заметил через 8 минут
  clock.t += 8 * MIN;
  const list = hall.offlineSessions();
  assert.deepEqual(list.map((x) => [x.pcName, x.guestName, x.since]), [['ПК 1', 'Тимур', clock.t - 8 * MIN], ['ПК 3', 'Азиз', clock.t - 8 * MIN]]);

  const out = await hall.pauseOffline({ operator: 'Дильшод' });
  assert.equal(out.paused, 2);
  const v1 = hall.session(s1.id);
  assert.equal(v1.status, 'paused');
  assert.equal(v1.remainingMs, 50 * MIN, 'гость не потерял 8 минут, пока кассир заметил');
  assert.equal(hall.session(s2.id).status, 'active', 'кто на связи — играет дальше');
  assert.equal(hall.session(s3.id).status, 'paused');
  assert.deepEqual(hall.offlineSessions(), [], 'на паузе — больше не в списке');

  // Свет дали через полчаса: продолжили — снова 50 минут
  clock.t += 30 * MIN;
  online.add(a);
  await hall.resumeSession(s1.id, 'Дильшод');
  assert.equal(hall.session(s1.id).remainingMs, 50 * MIN);
  // Без лимита: за время без света денег не берётся — 10 минут, а не 48
  online.add(c);
  assert.equal(hall.previewStop(s3.id).playedMinutes, 10);
  assert.ok(hall.events(20).some((e) => e.kind === 'sessions.pause_offline'));
});

test('пауза отключившимся — только тем, кого видел кассир; пропажа без отметки — пауза с этого момента', async () => {
  const clock = { t: Date.UTC(2026, 10, 20, 15, 0) };
  const online = new Set<number>();
  const link: PcLink = { isOnline: (id) => online.has(id), push: async () => true, drop: () => {} };
  const hall = new Hall(new Db(':memory:'), { now: () => clock.t, tzOffsetMin: 300 });
  hall.attach(link);
  hall.setTariff({ hourlyRate: 12_000 });
  hall.openShift({ cashStart: 0, operator: 'Дильшод' });
  const [a, b] = ['ПК 1', 'ПК 2'].map((name) => hall.addPc({ name, zone: '' }).id);
  online.add(a).add(b);
  const s1 = await hall.startSession({ pcId: a, purchase: { mode: 'time', minutes: 60 }, payment: { cash: 12_000 }, operator: 'Дильшод' });
  const s2 = await hall.startSession({ pcId: b, purchase: { mode: 'time', minutes: 60 }, payment: { cash: 12_000 }, operator: 'Дильшод' });
  clock.t += 20 * MIN;
  online.clear();
  // Касса не знает, когда пропали (например, сама перезапускалась): since — нет, пауза — сейчас
  assert.deepEqual(hall.offlineSessions().map((x) => x.since), [null, null]);
  const out = await hall.pauseOffline({ ids: [s1.id], operator: 'Дильшод' });
  assert.equal(out.paused, 1);
  assert.equal(hall.session(s1.id).remainingMs, 40 * MIN);
  assert.equal(hall.session(s2.id).status, 'active');
});

test('касса запоминает, когда компьютер пропал: последний сигнал, но не раньше чем за 15 секунд до обнаружения', async () => {
  const { AgentHub } = await import('./agents.js');
  const { SimPc } = await import('./sim.js');
  const clock = { t: Date.UTC(2026, 10, 20, 15, 0) };
  const hall = new Hall(new Db(':memory:'), { now: () => clock.t, tzOffsetMin: 300 });
  const hub = new AgentHub(hall, { ackTimeoutMs: 250, pingMs: 60_000, helloTimeoutMs: 500 });
  const port = await hub.listen(0, '127.0.0.1');
  try {
    const pc = hall.addPc({ name: 'ПК 1', zone: '' });
    const sim = new SimPc(`ws://127.0.0.1:${port}/agent`, { now: () => clock.t, statusMs: 60_000 });
    await sim.pair(pc.code);
    assert.equal(hub.lostAt(pc.id), null, 'на связи');
    // Первые сообщения после подключения (список игр) дошли — дальше компьютер молчит
    for (let i = 0; i < 50 && hub.gamesOf(pc.id) === null; i++) await new Promise((r) => setTimeout(r, 20));
    // Последний сигнал был давно (по часам кассы), а пропажу касса заметила сейчас
    clock.t += 10 * 60_000;
    sim.close();
    for (let i = 0; i < 50 && hub.isOnline(pc.id); i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(hub.lostAt(pc.id), clock.t - 15_000);
  } finally {
    await hub.close();
  }
});
