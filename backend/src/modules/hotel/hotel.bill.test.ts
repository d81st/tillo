import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkoutEnd, isWeekendNight, quoteStay } from './hotel.bill.js';

test('будни и выходные ночи считаются отдельно', () => {
  // 2026-11-05 четверг, 2026-11-09 понедельник: ночи чт, пт, сб, вс
  assert.equal(isWeekendNight('2026-11-06'), true);
  assert.equal(isWeekendNight('2026-11-07'), true);
  assert.equal(isWeekendNight('2026-11-08'), false);
  const q = quoteStay('2026-11-05', '2026-11-09', 200_000, 250_000);
  assert.equal(q.nights, 4);
  assert.equal(q.weekendNights, 2);
  assert.equal(q.amount, 200_000 * 2 + 250_000 * 2);
});

test('без тарифа выходного все ночи по обычной цене', () => {
  const q = quoteStay('2026-11-06', '2026-11-08', 100_000, null);
  assert.equal(q.amount, 200_000);
});

test('выезд в день заезда — одна ночь', () => {
  assert.equal(checkoutEnd('2026-11-07', '2026-11-07'), '2026-11-08');
  assert.equal(quoteStay('2026-11-07', checkoutEnd('2026-11-07', '2026-11-07'), 100_000, null).nights, 1);
});
