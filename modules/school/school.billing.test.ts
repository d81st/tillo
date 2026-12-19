import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lessonDates, monthCharge, monthsBetween, weekday } from './school.billing.js';

// Ноябрь 2026: 1-е — воскресенье. Пн/Ср/Пт: 2,4,6,9,11,13,16,18,20,23,25,27,30 — 13 занятий
const MWF = [0, 2, 4];

test('дни недели и даты занятий', () => {
  assert.equal(weekday('2026-11-02'), 0, 'понедельник');
  assert.equal(weekday('2026-11-01'), 6, 'воскресенье');
  assert.equal(lessonDates(MWF, '2026-11-01', '2026-11-30').length, 13);
  assert.deepEqual(lessonDates(MWF, '2026-11-14', '2026-11-18'), ['2026-11-16', '2026-11-18']);
  assert.deepEqual(monthsBetween('2026-10-15', '2027-01-03'), ['2026-10-01', '2026-11-01', '2026-12-01', '2027-01-01']);
});

test('начисление за месяц: целый месяц, приход и уход посреди месяца', () => {
  const g = { days: MWF, startedOn: '2026-09-01' };
  assert.deepEqual(monthCharge(400_000, g, { joinedOn: '2026-10-20', leftOn: null }, '2026-11-01'), { amount: 400_000, lessons: 13, totalLessons: 13 });
  // Пришёл 16-го: застал 7 из 13 занятий — 400 000 × 7/13 = 215 384,6 → 215 400
  assert.deepEqual(monthCharge(400_000, g, { joinedOn: '2026-11-16', leftOn: null }, '2026-11-01'), { amount: 215_400, lessons: 7, totalLessons: 13 });
  // Ушёл 11-го (занятие 11-го было): 5 из 13
  assert.deepEqual(monthCharge(400_000, g, { joinedOn: '2026-10-01', leftOn: '2026-11-11' }, '2026-11-01'), { amount: 153_800, lessons: 5, totalLessons: 13 });
  // В месяце после ухода и до прихода — ничего
  assert.equal(monthCharge(400_000, g, { joinedOn: '2026-10-01', leftOn: '2026-10-31' }, '2026-11-01'), null);
  assert.equal(monthCharge(400_000, g, { joinedOn: '2026-12-01', leftOn: null }, '2026-11-01'), null);
});

test('группа стартовала посреди месяца — занятия месяца считаются с её старта', () => {
  const g = { days: MWF, startedOn: '2026-11-16' };
  // С 16-го — 7 занятий, и ученик с первого занятия группы платит полную цену
  assert.deepEqual(monthCharge(400_000, g, { joinedOn: '2026-11-01', leftOn: null }, '2026-11-01'), { amount: 400_000, lessons: 7, totalLessons: 7 });
  assert.equal(monthCharge(400_000, g, { joinedOn: '2026-10-01', leftOn: null }, '2026-10-01'), null);
});
