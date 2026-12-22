import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from './db.js';
import { Hall } from './hall.js';

/** X- и Z-отчёт: сходится с кассой смены, а Z не меняется от того, что было после сдачи */

const MIN = 60_000;

test('X и Z: по видам продаж, возвраты, кассиры и нарастающий итог', async () => {
  const clock = { t: Date.UTC(2026, 11, 22, 10, 0) };
  const hall = new Hall(new Db(':memory:'), { now: () => clock.t, tzOffsetMin: 300 });
  hall.attach({ isOnline: () => true, push: async () => true, drop: () => {} });
  hall.setClubName('Arena');
  hall.setTariff({ hourlyRate: 12_000 });
  hall.bar.applyCatalog([{ id: 1, name: 'Кола', price: 10_000, category: '', trackStock: false, stock: 0 }]);
  const [a, b] = ['ПК 1', 'ПК 2'].map((name) => hall.addPc({ name, zone: '' }).id);
  const time = { mode: 'time' as const, minutes: 60 };

  hall.openShift({ cashStart: 50_000, operator: 'Дильшод' });
  const s = await hall.startSession({ pcId: a, purchase: time, payment: { cash: 6_000, card: 6_000 }, operator: 'Дильшод' });
  await hall.startSession({ pcId: b, purchase: time, payment: { card: 12_000 }, operator: 'Шахзод' });
  hall.bar.sell({ items: [{ productId: 1, qty: 2 }], payment: { cash: 20_000 }, operator: 'Дильшод' });
  const g = hall.guests.add({ name: 'Камила', phone: '', login: null, pin: '' });
  hall.topUpGuest(g.id, { payment: { cash: 30_000 }, operator: 'Дильшод' });
  await hall.adjustSession(s.id, { minutes: 15, reason: 'сбой', operator: 'Шахзод' });
  clock.t += 30 * MIN;
  await hall.stopSession(s.id, { refundTo: 'cash', operator: 'Дильшод' });
  hall.collectCash({ amount: 40_000, operator: 'Шахзод' });

  const id = hall.currentShift()!.id;
  const x = hall.shiftReport(id, 'Шахзод');
  assert.deepEqual([x.kind, x.club, x.by, x.shift.collected], ['X', 'Arena', 'Шахзод', 40_000]);
  assert.deepEqual(x.sales, { time: { cash: 6_000, card: 18_000, other: 0 }, bar: { cash: 20_000, card: 0, other: 0 }, balance: { cash: 30_000, card: 0, other: 0 } });
  assert.deepEqual([x.refundCount, x.topupCount, x.freeMinutes, x.fineMinutes], [1, 1, 15, 0]);
  // Отчёт и касса смены считают одно и то же
  const net = (m: 'cash' | 'card' | 'other') => (['time', 'bar', 'balance'] as const).reduce((n, k) => n + x.sales[k][m] - x.refunds[k][m], 0);
  assert.deepEqual([net('cash'), net('card'), net('other')], [x.shift.cash.net, x.shift.card.net, x.shift.other.net]);
  const total = net('cash') + net('card');
  assert.ok(x.shift.cash.refunds > 0);
  assert.deepEqual([x.operators.reduce((n, o) => n + o.net, 0), x.grandTotal], [total, total]);

  hall.closeShift({ cashCounted: x.shift.cashExpected - 1_000, operator: 'Дильшод' });
  const z = hall.shiftReport(id, 'Шахзод');
  assert.deepEqual([z.kind, z.shift.discrepancy, z.grandTotal], ['Z', -1_000, total]);

  // Следующая смена Z прежней не меняет, а нарастающий итог продолжает
  clock.t += MIN;
  hall.openShift({ cashStart: 0, operator: 'Дильшод' });
  hall.bar.sell({ items: [{ productId: 1, qty: 1 }], payment: { cash: 10_000 }, operator: 'Дильшод' });
  assert.deepEqual({ ...hall.shiftReport(id, 'Шахзод'), at: z.at }, z);
  assert.equal(hall.shiftReport(hall.currentShift()!.id, 'Шахзод').grandTotal, total + 10_000);
});
