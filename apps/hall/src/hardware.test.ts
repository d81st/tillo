import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from './db.js';
import { Hall } from './hall.js';
import type { Hardware } from './protocol.js';

const FULL: Hardware = { cpu: 'Intel Core i5-12400F', gpu: 'NVIDIA GeForce RTX 3060', ramMb: 16_384, disks: [{ name: 'Samsung SSD 980 1TB', gb: 1000 }] };

function hall() {
  const h = new Hall(new Db(':memory:'), { now: () => 1000 });
  const pc = h.addPc({ name: 'ПК 1', zone: '' });
  const view = () => h.hardware.list()[0];
  return { h, id: pc.id, code: pc.code, view, seen: () => h.snapshot()[0].hardwareChanged, log: (kind: string) => h.events(50).filter((e) => e.kind === kind) };
}

test('железо запоминается; замену видно, пока администратор не проверил', () => {
  const t = hall();
  assert.deepEqual([t.view().hardware, t.seen()], [null, false]);
  t.h.noteHardware(t.id, FULL);
  t.h.noteHardware(t.id, FULL);
  assert.deepEqual([t.view().hardware, t.view().was, t.log('pc.hardware').length], [FULL, null, 0]);

  // Вынули планку памяти
  const less = { ...FULL, ramMb: 8192 };
  t.h.noteHardware(t.id, less);
  t.h.noteHardware(t.id, less);
  assert.equal(t.seen(), true);
  assert.deepEqual(t.view().was, FULL);
  assert.deepEqual(t.log('pc.hardware').map((e) => e.data), [{ was: FULL, now: less }]);

  // Потом ещё и видеокарту: «было» — то, что до всех замен
  t.h.noteHardware(t.id, { ...less, gpu: 'NVIDIA GeForce GT 710' });
  assert.deepEqual(t.view().was, FULL);
  t.h.checkHardware(t.id, 'Админ');
  t.h.checkHardware(t.id, 'Админ');
  assert.deepEqual([t.seen(), t.view().was, t.log('pc.hardware.check').length], [false, null, 1]);
});

test('вернули на место — проверять нечего', () => {
  const t = hall();
  t.h.noteHardware(t.id, FULL);
  t.h.noteHardware(t.id, { ...FULL, disks: [] , ramMb: 8192 });
  assert.deepEqual(t.view().hardware?.disks, FULL.disks, 'диск не отозвался — это не пропажа');
  t.h.noteHardware(t.id, FULL);
  assert.deepEqual([t.seen(), t.log('pc.hardware').length], [false, 2]);
});

test('не узнала программа — не замена; порядок дисков не важен', () => {
  const t = hall();
  const [a, b] = [{ name: 'B', gb: 500 }, { name: 'A', gb: 2000 }];
  t.h.noteHardware(t.id, { cpu: 'i5', gpu: '', ramMb: 0, disks: [a, b] });
  t.h.noteHardware(t.id, { cpu: 'i5', gpu: 'RTX 3060', ramMb: 16_384, disks: [b, a] });
  t.h.noteHardware(t.id, { cpu: '', gpu: '', ramMb: 0, disks: [] });
  assert.deepEqual(t.view().hardware, { cpu: 'i5', gpu: 'RTX 3060', ramMb: 16_384, disks: [b, a] });
  assert.deepEqual([t.seen(), t.log('pc.hardware').length], [false, 0]);
});

test('компьютер подключили заново кодом — сравнивать не с чем', () => {
  const t = hall();
  t.h.claimPairCode(t.code, 'PC-1', '1');
  t.h.noteHardware(t.id, FULL);
  t.h.noteHardware(t.id, { ...FULL, ramMb: 8192 });
  t.h.claimPairCode(t.h.newPairCode(t.id).code, 'PC-2', '1');
  assert.deepEqual([t.view().hardware, t.seen()], [null, false]);
  assert.throws(() => t.h.checkHardware(777, 'Админ'), /не найден/);
});
