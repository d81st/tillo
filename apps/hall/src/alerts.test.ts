import assert from 'node:assert/strict';
import { test } from 'node:test';

/** Правила звуков кассы живут в экране (app/), а проверяются здесь, вместе с остальной кассой */
interface Pc {
  id: number;
  name: string;
  online: boolean;
  callAt: number | null;
  session: { id: number; endsAt: number | null; status: string; guestName: string; self?: boolean } | null;
}
type Data = { now: number; pcs: Pc[] };
const { alertsBetween, snapshotOf } = (await import(new URL('../app/src/features/alerts/alerts.ts', import.meta.url).href)) as {
  snapshotOf: (d: Data) => object;
  alertsBetween: (prev: object | null, next: Data) => Array<{ kind: string; text: string }>;
};

const pc = (id: number, over: Partial<Pc> = {}): Pc => ({ id, name: `ПК ${id}`, online: true, callAt: null, session: null, ...over });
const play = (id: number, endsAt: number | null, over: Partial<NonNullable<Pc['session']>> = {}) => ({ id, endsAt, status: 'active', guestName: 'Азиз', ...over });
const kinds = (before: Pc[] | null, now: number, after: Pc[]) => alertsBetween(before && snapshotOf({ now: 0, pcs: before }), { now, pcs: after }).map((a) => a.kind);

test('конец времени: звонит, когда вышло время, и молчит, когда завершил кассир', () => {
  const before = [pc(1, { session: play(10, 60_000) })];
  assert.deepEqual(kinds(before, 60_500, [pc(1)]), ['end']);
  assert.deepEqual(kinds(before, 30_000, [pc(1)]), [], 'кассир завершил раньше — он это знает');
  assert.deepEqual(kinds(before, 60_500, [pc(1, { session: play(10, 120_000) })]), [], 'продлили — игра идёт');
  assert.deepEqual(kinds([pc(1, { session: play(10, null) })], 60_500, [pc(1)]), [], 'без лимита завершает кассир');
  assert.deepEqual(kinds([pc(1, { session: play(10, 60_000, { status: 'paused' }) })], 90_000, [pc(1)]), [], 'на паузе время не выходит');
});

test('связь: звонит о компьютере, за которым играют; выключенный свободный — не повод', () => {
  assert.deepEqual(kinds([pc(1, { session: play(10, 60_000) })], 5_000, [pc(1, { online: false, session: play(10, 60_000) })]), ['lost']);
  assert.deepEqual(kinds([pc(1)], 5_000, [pc(1, { online: false })]), []);
  assert.deepEqual(kinds([pc(1, { online: false, session: play(10, 60_000) })], 5_000, [pc(1, { online: false, session: play(10, 60_000) })]), [], 'об одном обрыве — один раз');
});

test('вызов, гость сел сам и порядок: срочное первым', () => {
  assert.deepEqual(kinds([pc(1)], 5_000, [pc(1, { callAt: 4_000 })]), ['call']);
  assert.deepEqual(kinds([pc(1, { callAt: 4_000 })], 7_000, [pc(1, { callAt: 4_000 })]), []);
  assert.deepEqual(kinds([pc(1)], 5_000, [pc(1, { session: play(11, 60_000, { self: true }) })]), ['self']);
  assert.deepEqual(kinds([pc(1)], 5_000, [pc(1, { session: play(11, 60_000, { self: false }) })]), [], 'посадил кассир');
  const before = [pc(1, { session: play(10, 5_000) }), pc(2, { session: play(12, 90_000) }), pc(3)];
  assert.deepEqual(kinds(before, 5_200, [pc(1), pc(2, { online: false, session: play(12, 90_000) }), pc(3, { callAt: 5_000 })]), ['call', 'lost', 'end']);
});

test('экран только открыли: о прошлом молчим, но ждущий гость слышен', () => {
  assert.deepEqual(kinds(null, 5_000, [pc(1, { online: false, session: play(10, 1_000, { self: true }) }), pc(2, { callAt: 1_000 })]), ['call']);
});
