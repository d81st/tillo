import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contentHash } from './content-hash.js';

test('отпечаток не зависит от порядка полей, но меняется от данных', () => {
  assert.equal(contentHash({ a: 1, b: { c: [1, 2], d: 'x' } }), contentHash({ b: { d: 'x', c: [1, 2] }, a: 1 }));
  assert.notEqual(contentHash({ a: 1 }), contentHash({ a: 2 }));
  assert.notEqual(contentHash({ a: [1, 2] }), contentHash({ a: [2, 1] }), 'порядок строк в списке важен');
  assert.equal(contentHash({ d: new Date('2026-12-05T00:00:00Z') }), contentHash({ d: '2026-12-05T00:00:00.000Z' }));
  assert.match(contentHash({}), /^[0-9a-f]{64}$/);
});
