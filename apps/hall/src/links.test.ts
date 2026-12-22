import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { AgentHub } from './agents.js';
import { Db } from './db.js';
import { Hall } from './hall.js';
import { SimPc } from './sim.js';

/** История связи: у кого рвётся кабель, когда пропал весь зал и когда не работала сама касса */

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;

function make(names: string[]) {
  const clock = { t: Date.UTC(2026, 11, 22, 10, 0) };
  const db = new Db(':memory:');
  const hall = new Hall(db, { now: () => clock.t, tzOffsetMin: 300 });
  const ids = names.map((name) => hall.addPc({ name, zone: '' }).id);
  /** Компьютер пропал сейчас и вернулся через ms (null — не вернулся) */
  const gone = (i: number, ms: number | null, guest?: string, power = false) => {
    hall.links.lost(ids[i], clock.t, power, guest);
    if (ms === null) return;
    clock.t += ms;
    hall.links.back(ids[i]);
  };
  return { clock, db, hall, ids, gone };
}

describe('история связи', () => {
  test('обрыв — при госте или короткий; надолго пропавший свободный ПК и выключенный из кассы обрывом не считаются', () => {
    const { clock, hall, gone } = make(['ПК 1', 'ПК 2', 'ПК 3']);
    gone(0, 40 * SEC, 'Азиз');
    clock.t += HOUR;
    gone(0, 20 * SEC);
    clock.t += HOUR;
    gone(1, 45 * MIN, '');
    gone(2, 5 * HOUR);
    clock.t += HOUR;
    gone(2, 2 * MIN, undefined, true);
    const h = hall.links.history(7);
    assert.deepEqual(h.worst, [
      { pc: 'ПК 1', drops: 2, withGuest: 1, downMs: 60 * SEC },
      { pc: 'ПК 2', drops: 1, withGuest: 1, downMs: 45 * MIN },
    ]);
    // Новые сверху
    assert.deepEqual(h.items.map((i) => [i.kind, i.pcs[0], i.fault, i.guests]), [
      ['power', 'ПК 3', false, []],
      ['lost', 'ПК 3', false, []],
      ['lost', 'ПК 2', true, ['гость']],
      ['lost', 'ПК 1', true, []],
      ['lost', 'ПК 1', true, ['Азиз']],
    ]);
    assert.equal(h.together, 0);
  });

  test('трое и больше пропали разом — одна запись, и кабель каждого компьютера в ней не виноват', () => {
    const { clock, hall, ids } = make(['ПК 1', 'ПК 2', 'ПК 3', 'ПК 4']);
    for (const id of ids) {
      hall.links.lost(id, clock.t, false, id === ids[0] ? 'Лола' : undefined);
      clock.t += 3 * SEC;
    }
    clock.t += MIN;
    for (const id of ids.slice(0, 3)) hall.links.back(id);
    let h = hall.links.history(1);
    assert.deepEqual([h.items.length, h.items[0].pcs.length, h.items[0].to, h.together, h.worst], [1, 4, null, 1, []], 'четвёртый ещё не вернулся');
    hall.links.back(ids[3]);
    h = hall.links.history(1);
    assert.deepEqual([h.items[0].to, h.items[0].guests], [clock.t, ['Лола']]);

    // Двое рядом по времени — ещё не общий обрыв
    clock.t += HOUR;
    hall.links.lost(ids[0], clock.t, false);
    hall.links.lost(ids[1], clock.t + SEC, false);
    clock.t += MIN;
    hall.links.back(ids[0]);
    hall.links.back(ids[1]);
    h = hall.links.history(1);
    assert.deepEqual([h.items.length, h.together, h.worst.map((w) => w.pc).sort()], [3, 1, ['ПК 1', 'ПК 2']]);
  });

  test('касса не работала: перерыв виден после запуска; быстрый перезапуск и копия базы его не дают', () => {
    const { clock, db } = make([]);
    const start = (restored = false) => {
      const hall = new Hall(db, { now: () => clock.t, tzOffsetMin: 300 });
      hall.links.started(restored);
      return hall;
    };
    start().tick();
    const stopped = clock.t;
    clock.t += 40 * SEC;
    assert.equal(start().links.history(7).items.length, 0);
    clock.t += 7 * HOUR;
    const items = start().links.history(7).items;
    assert.deepEqual(items.map((i) => [i.kind, i.from, i.to]), [['kassa', stopped + 40 * SEC, clock.t]]);
    clock.t += 24 * HOUR;
    assert.equal(start(true).links.history(7).items.length, 1);
    // Старше полугода — убирается
    clock.t += 181 * 24 * HOUR;
    start(true);
    assert.equal(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM link_breaks')!.n, 0);
  });

  test('с настоящим подключением: выключение из кассы, обновление программы, убранный компьютер', async () => {
    const clock = { t: Date.UTC(2026, 11, 22, 10, 0) };
    const hall = new Hall(new Db(':memory:'), { now: () => clock.t, tzOffsetMin: 300 });
    const hub = new AgentHub(hall, { ackTimeoutMs: 500, pingMs: 60_000 });
    const url = `ws://127.0.0.1:${await hub.listen(0, '127.0.0.1')}/agent`;
    try {
      const pc = hall.addPc({ name: 'ПК 1', zone: '' });
      const sim = new SimPc(url, { version: '1.0.0' });
      await sim.pair(pc.code);
      const drop = async (s: SimPc) => {
        s.close();
        for (let i = 0; i < 100 && hub.isOnline(pc.id); i++) await new Promise((r) => setTimeout(r, 10));
        clock.t += 20 * SEC;
      };
      const kinds = () => hall.links.history(1).items.map((i) => [i.kind, i.to !== null]);

      assert.equal(await hub.power(pc.id, 'reboot'), true);
      await drop(sim);
      assert.equal(hall.snapshot()[0].drops, 0, 'перезагрузка из кассы — не обрыв');
      await sim.connect();
      await drop(sim);
      assert.equal(hall.snapshot()[0].drops, 1);
      assert.deepEqual(kinds(), [['lost', false], ['power', true]]);

      const updated = new SimPc(url, { version: '1.1.0' });
      await updated.connect(sim.key!);
      assert.deepEqual(kinds(), [['update', true], ['power', true]]);
      assert.equal(hall.snapshot()[0].drops, 0);

      await drop(updated);
      hall.removePc(pc.id);
      assert.deepEqual(kinds()[0], ['lost', true], 'убранный компьютер больше не ждём');
    } finally {
      await hub.close();
    }
  });
});
