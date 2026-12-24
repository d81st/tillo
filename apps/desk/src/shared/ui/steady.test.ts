import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import { steady } from './steady.ts';

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
});
const make = () => {
  const log: boolean[] = [];
  return { log, s: steady((on) => log.push(on), { after: 150, min: 400 }) };
};
const wait = (ms: number) => mock.timers.tick(ms);

test('быстрый ответ — ничего не мелькнуло', () => {
  const { log, s } = make();
  s.set(true);
  wait(140);
  s.set(false);
  wait(2000);
  assert.deepEqual(log, []);
});

test('показали, и сразу пришёл ответ — знак держится, чтобы его успели заметить', () => {
  const { log, s } = make();
  s.set(true);
  wait(150);
  assert.deepEqual(log, [true]);
  wait(50);
  s.set(false);
  wait(340);
  assert.deepEqual(log, [true]);
  wait(20);
  assert.deepEqual(log, [true, false]);
});

test('долгое ожидание — знак убран сразу, как оно закончилось', () => {
  const { log, s } = make();
  s.set(true);
  wait(150); // по частям: поддельные часы ставят конец отрезка уже во время таймера
  wait(2850);
  s.set(false);
  wait(1);
  assert.deepEqual(log, [true, false]);
});

test('два ожидания подряд — один знак, без мигания между ними', () => {
  const { log, s } = make();
  s.set(true);
  wait(200);
  s.set(false);
  wait(100);
  s.set(true);
  wait(1000);
  assert.deepEqual(log, [true]);
  s.set(false);
  wait(1);
  assert.deepEqual(log, [true, false]);
});

test('место закрыли — таймер не сработает', () => {
  const { log, s } = make();
  s.set(true);
  s.stop();
  wait(1000);
  assert.deepEqual(log, []);
});
