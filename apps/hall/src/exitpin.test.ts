import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { test } from 'node:test';
import { Db } from './db.js';
import { Hall, HallError, type PcLink } from './hall.js';
import type { PcState } from './protocol.js';

/** ПИН выхода из программы на ПК: касса хранит и рассылает только проверочную запись, ПИН — 6–8 цифр */
test('ПИН выхода: проверочная запись уходит на ПК сразу, сам ПИН нигде не хранится', () => {
  const pushed: PcState[] = [];
  const link: PcLink = { isOnline: () => true, push: async (_id, s) => (pushed.push(s), true), drop: () => {} };
  const db = new Db(':memory:');
  const hall = new Hall(db);
  hall.attach(link);
  const pc = hall.addPc({ name: 'ПК 1', zone: '' });
  assert.equal(hall.stateFor(pc.id).exitPin, null);
  for (const bad of ['1234', '123456789', 'abcdef']) assert.throws(() => hall.setExitPin(bad, 'Админ'), (e: HallError) => e.code === 'VALIDATION');

  hall.setExitPin('246810', 'Админ');
  const p = hall.stateFor(pc.id).exitPin!;
  assert.equal(pbkdf2Sync('246810', Buffer.from(p.salt, 'base64'), p.iter, 32, 'sha256').toString('base64'), p.hash);
  assert.ok(!JSON.stringify(db.all('SELECT * FROM settings')).includes('246810'), 'в базе нет самого ПИНа');
  assert.deepEqual(pushed.at(-1)?.exitPin, p, 'компьютеры на связи получили сразу');

  hall.setExitPin(null, 'Админ');
  assert.equal(hall.stateFor(pc.id).exitPin, null);
  assert.ok(hall.events(5).some((e) => e.kind === 'exit_pin.remove'));
});

test('очистка после гостя: выход из игровых аккаунтов по умолчанию включён, выключение уходит на ПК сразу', () => {
  const pushed: PcState[] = [];
  const link: PcLink = { isOnline: () => true, push: async (_id, s) => (pushed.push(s), true), drop: () => {} };
  const hall = new Hall(new Db(':memory:'));
  hall.attach(link);
  const pc = hall.addPc({ name: 'ПК 1', zone: '' });
  assert.deepEqual(hall.stateFor(pc.id).cleanup, { accounts: true, apps: true });
  hall.setCleanupAccounts(false, 'Админ');
  assert.deepEqual(hall.stateFor(pc.id).cleanup, { accounts: false, apps: true });
  assert.deepEqual(pushed.at(-1)?.cleanup, { accounts: false, apps: true }, 'компьютеры на связи получили сразу');
  hall.setCleanupApps(false, 'Админ');
  assert.deepEqual(pushed.at(-1)?.cleanup, { accounts: false, apps: false });
  assert.ok(hall.events(5).some((e) => e.kind === 'cleanup.apps'));
  assert.ok(hall.events(5).some((e) => e.kind === 'cleanup.accounts'));
  hall.setCleanupAccounts(true, 'Админ');
  assert.equal(hall.cleanupAccounts, true);
});
