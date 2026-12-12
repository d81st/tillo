import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { changed, collectChanges, flushLive, publish, publishChanges, resetLive, subscribe } from './live.service.js';
import type { LiveEvent } from './live.types.js';

/** Шина живых данных без базы: склейка, номера, повтор после обрыва, изменения запроса */

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

afterEach(() => resetLive());

test('изменения за короткое окно склеиваются в одно событие, темы — без повторов и по порядку', async () => {
  const got: LiveEvent[] = [];
  const sub = subscribe(7, undefined, (ev) => got.push(ev));
  publish(7, ['sales']);
  publish(7, ['audit', 'sales']);
  publish(7, ['shifts']);
  assert.equal(got.length, 0, 'до окна склейки ничего не уходит');
  await wait(250);
  assert.equal(got.length, 1);
  assert.deepEqual(got[0].topics, ['audit', 'sales', 'shifts']);
  assert.equal(got[0].seq, 1);
  assert.match(got[0].id, /^[0-9a-f]{8}\.1$/);
  sub.unsubscribe();
});

test('чужой бизнес событий не получает', async () => {
  const mine: LiveEvent[] = [];
  const alien: LiveEvent[] = [];
  subscribe(1, undefined, (ev) => mine.push(ev));
  subscribe(2, undefined, (ev) => alien.push(ev));
  publish(1, ['sales']);
  await wait(250);
  assert.equal(mine.length, 1);
  assert.equal(alien.length, 0);
});

test('после обрыва досылается пропущенное; номер другого запуска или слишком старый — reset', async () => {
  const first: LiveEvent[] = [];
  const sub = subscribe(3, undefined, (ev) => first.push(ev));
  publish(3, ['a']);
  await wait(200);
  sub.unsubscribe();
  // Экран отключился, пока шли изменения
  publish(3, ['b']);
  await wait(200);
  publish(3, ['c']);
  await wait(200);

  const again = subscribe(3, first[0].id, () => {});
  assert.equal(again.replay.kind, 'events');
  assert.deepEqual(again.replay.kind === 'events' && again.replay.events.map((e) => e.topics[0]), ['b', 'c']);
  again.unsubscribe();

  // Ничего не пропущено — пустой повтор
  const last = again.replay.kind === 'events' ? again.replay.events.at(-1)!.id : '';
  const fresh = subscribe(3, last, () => {});
  assert.deepEqual(fresh.replay, { kind: 'events', events: [] });
  fresh.unsubscribe();

  for (const bad of ['00000000.1', 'мусор', `${first[0].id.split('.')[0]}.999`]) {
    assert.equal(subscribe(3, bad, () => {}).replay.kind, 'reset', bad);
  }
  // История короткая: слишком старый номер — reset
  for (let i = 0; i < 300; i++) {
    publish(3, [`t${i}`]);
    flushLive();
  }
  assert.equal(subscribe(3, first[0].id, () => {}).replay.kind, 'reset');
});

test('изменения запроса уходят только по команде (после успешного ответа), без бизнеса вне запроса — не уходят', async () => {
  const got: LiveEvent[] = [];
  subscribe(5, undefined, (ev) => got.push(ev));
  subscribe(6, undefined, (ev) => got.push(ev));

  // Вне запроса и без бизнеса — некуда отправлять
  changed('audit');
  // Вне запроса с бизнесом — сразу
  changed('audit', 6);

  const work = collectChanges(async () => {
    changed('audit');
    changed('sales');
    changed('audit', 6);
    return 42;
  });
  assert.equal(await work.result, 42);
  await wait(250);
  assert.deepEqual(got.map((e) => e.topics), [['audit']], 'до publishChanges ушло только событие вне запроса');

  publishChanges(work.changes, 5);
  await wait(250);
  assert.deepEqual(got.slice(1).map((e) => e.topics).sort(), [['audit'], ['audit', 'sales']]);
});
