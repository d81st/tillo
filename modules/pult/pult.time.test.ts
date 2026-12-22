import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sameTimeDelta } from './pult.time.js';

const h = (hour: number, revenue: number) => ({ hour, revenue });

test('к вчера на это время: ночные часы — с обеих сторон, текущий час — по минутам', () => {
  // Ночь 00–02 одинаковая оба дня: раньше она входила только в «сегодня» и завышала сравнение
  assert.equal(sameTimeDelta([h(0, 100), h(12, 100)], [h(0, 100), h(12, 100), h(20, 100)], 13, 0), 0);
  assert.equal(sameTimeDelta([h(12, 100)], [h(12, 200)], 12, 30), 0);
  assert.equal(sameTimeDelta([h(12, 50)], [h(12, 100), h(20, 100)], 13, 0), -50);
});

test('к вчера на это время: вчера почти ничего не было — сравнения нет', () => {
  assert.equal(sameTimeDelta([h(12, 800)], [h(11, 10), h(20, 1000)], 13, 0), null);
  assert.equal(sameTimeDelta([h(12, 800)], [], 13, 0), null);
});
