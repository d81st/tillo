import assert from 'node:assert/strict';
import { test } from 'node:test';
import { callName, lostFields, mergeShape, shapeOf, unknownFields } from './index.js';

test('форма значения: поля и типы без данных, элементы массива — общей формой', () => {
  assert.deepEqual(shapeOf({ a: 1, b: 'x', c: null, d: [{ e: true }, { e: false, f: 2 }] }), {
    types: ['object'],
    fields: {
      a: { types: ['number'] },
      b: { types: ['string'] },
      c: { types: ['null'] },
      d: { types: ['array'], items: { types: ['object'], fields: { e: { types: ['boolean'] }, f: { types: ['number'], optional: true } } } },
    },
  });
  assert.deepEqual(shapeOf([]), { types: ['array'] });
});

test('общая форма: типы объединяются, поле не из каждого ответа — необязательное', () => {
  const s = mergeShape(shapeOf({ a: 1, b: { x: 1 } }), shapeOf({ a: null, b: null, c: 'z' }));
  assert.deepEqual(s.fields!.a.types, ['null', 'number']);
  assert.deepEqual(s.fields!.b.types, ['null', 'object']);
  assert.equal(s.fields!.b.fields!.x.optional, undefined, 'у null полей нет — x не становится необязательным');
  assert.equal(s.fields!.c.optional, true);
});

test('проверка сервера: пропавшее поле и смена типа — ошибка, новое поле — нет', () => {
  const s = shapeOf({ ok: true, online: { on: true, title: 'Тест' }, list: [{ id: 1 }] });
  assert.deepEqual(lostFields(s, { ok: true, online: { on: false, title: 'Click' }, list: [{ id: 2, extra: 1 }], extra: 'новое' }), []);
  assert.deepEqual(lostFields(s, { ok: true, online: { on: true }, list: [] }), ['ответ.online.title: поле пропало']);
  assert.deepEqual(lostFields(s, { ok: 'да', online: { on: true, title: 'x' }, list: [{ id: '1' }] }), ['ответ.ok: было boolean, стало string', 'ответ.list[].id: было number, стало string']);
});

test('проверка клиента: поле, которого сервер не присылает, — ошибка', () => {
  const s = shapeOf({ ok: true, rows: [] });
  assert.deepEqual(unknownFields(s, { ok: true, rows: [{ any: 1 }] }), [], 'элементы массива неизвестны — не сверяем');
  assert.deepEqual(unknownFields(s, { ok: true, pricesVersion: 2 }), ['ответ.pricesVersion: такого поля сервер не присылает']);
  assert.deepEqual(unknownFields(s, { ok: 1 }), ['ответ.ok: сервер так не отвечает — number, а у сервера boolean']);
});

test('имя вызова: номера — :id, без строки запроса', () => {
  assert.equal(callName('post', '/online-topups/42/applied'), 'POST /online-topups/:id/applied');
  assert.equal(callName('GET', '/license?machine=KASSA-1'), 'GET /license');
});
