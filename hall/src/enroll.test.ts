import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Db } from './db.js';
import { Hall } from './hall.js';

const MIN = 60_000;

describe('один код на весь зал', () => {
  const setup = () => {
    const clock = { t: Date.UTC(2026, 11, 7, 12) };
    return { clock, hall: new Hall(new Db(':memory:'), { now: () => clock.t }) };
  };

  test('компьютеры заводятся сами по имени Windows; повтор того же компьютера — тот же ПК', () => {
    const { hall } = setup();
    assert.equal(hall.claimPairCode('123456', 'PC-01', '1.0.0'), null, 'без включённого кода — ничего');
    const e = hall.startEnrollment('Общий', 'Босс');
    const a = hall.claimPairCode(e.code, 'PC-01', '1.0.0');
    const b = hall.claimPairCode(e.code, 'PC-02', '1.0.0');
    assert.ok(a && b && a.pcId !== b.pcId);
    assert.deepEqual([a.name, b.name], ['PC-01', 'PC-02']);
    assert.equal(hall.snapshot().length, 2);
    assert.equal(hall.enrollment?.added, 2, 'код остаётся, пока не выключат: ставят на следующие ПК');
    // Тот же компьютер с ключом общим кодом не перехватить: чужой ключ не сбросить
    assert.equal(hall.claimPairCode(e.code, 'PC-01', '1.0.0'), null);
    // Другой компьютер с тем же именем получает своё имя
    assert.equal(hall.claimPairCode(e.code, 'PC-01 · учебный 2', '1.0.0')?.name, 'PC-01 2');
  });

  test('код действует час и выключается', () => {
    const { clock, hall } = setup();
    const e = hall.startEnrollment();
    clock.t += 61 * MIN;
    assert.equal(hall.enrollment, null);
    assert.equal(hall.claimPairCode(e.code, 'PC-09', '1'), null);
    const e2 = hall.startEnrollment();
    hall.stopEnrollment();
    assert.equal(hall.claimPairCode(e2.code, 'PC-09', '1'), null);
  });

  test('код ПК из кассы работает как раньше и не путается с общим', () => {
    const { hall } = setup();
    const pc = hall.addPc({ name: 'ПК 1' });
    const e = hall.startEnrollment();
    assert.notEqual(pc.code, e.code);
    assert.equal(hall.claimPairCode(pc.code, 'PC-01', '1')?.name, 'ПК 1');
  });
});
