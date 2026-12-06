import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compilePattern, dateParts, formatNumber, matchesDate, nextSequence, parseNumber, periodRange } from './numbering.js';

/** Номер заключения AvtoExpert Pro «ДД-N/ММ/07»: примеры из его тестов и документации */
const OFFICE = '{DD}-{N}/{MM}/07';
const d = (iso: string) => dateParts(iso)!;

test('номер по шаблону: день без нуля, месяц с нулём, постоянные знаки как есть', () => {
  assert.equal(formatNumber(OFFICE, d('2026-09-30'), 4), '30-4/09/07');
  assert.equal(formatNumber(OFFICE, d('2026-01-05'), 12), '05-12/01/07', 'день из двух цифр, как в настоящих заключениях (05-1/08/07)');
  assert.equal(formatNumber('{D}-{N}', d('2026-01-05'), 2), '5-2', '{D} — день без нуля');
  assert.equal(formatNumber('{N}/{YYYY}', d('2026-12-05'), 7), '7/2026');
  assert.equal(formatNumber('Э-{YY}{NNN}'.replace('{YY}{NNN}', '{YY}-{NNN}'), d('2026-12-05'), 7), 'Э-26-007');
});

test('разбор номера по шаблону', () => {
  assert.deepEqual(parseNumber(OFFICE, '30-4/09/07'), { n: 4, d: 30, m: 9 });
  assert.deepEqual(parseNumber(OFFICE, ' 5-12/01/07 '), { n: 12, d: 5, m: 1 });
  assert.deepEqual(parseNumber(OFFICE, '05-1/08/07'), { n: 1, d: 5, m: 8 }, 'номер из настоящего заключения читается');
  assert.equal(parseNumber(OFFICE, '30-4/09/08'), null);
  assert.equal(parseNumber(OFFICE, 'Э-1'), null);
  assert.deepEqual(parseNumber('{N}/{YYYY}', '7/2026'), { n: 7, y: 2026 });
  assert.deepEqual(parseNumber('{YY}-{N}', '26-15'), { n: 15, y: 2026 });
  assert.equal(parseNumber('{N}.{MM}', '0.05'), null, 'порядковый номер не бывает нулём');
});

test('следующий свободный номер: по дню, месяцу, году и без сброса; чужие строки пропускаются', () => {
  const taken = ['30-1/09/07', '30-2/09/07', '30-4/09/07', '29-9/09/07', '1-3/10/07', 'Э-1', ''];
  // день: на 30 сентября занято до 4 — следующий 5; номера других дней не мешают; дыру (3) не занимаем
  assert.equal(nextSequence(OFFICE, 'day', d('2026-09-30'), taken), 5);
  assert.equal(nextSequence(OFFICE, 'day', d('2026-09-28'), taken), 1);
  // месяц: порядок общий на сентябрь — в нём 9
  assert.equal(nextSequence('{N}/{MM}', 'month', d('2026-09-30'), ['3/09', '7/09', '12/10']), 8);
  // год и без сброса
  assert.equal(nextSequence('{N}/{YYYY}', 'year', d('2026-05-01'), ['5/2026', '9/2025']), 6);
  assert.equal(nextSequence('{N}/{YYYY}', 'year', d('2027-01-02'), ['5/2026', '9/2025']), 1);
  assert.equal(nextSequence('№{N}', 'never', d('2027-01-02'), ['№5', '№9', 'другое']), 10);
  assert.equal(nextSequence(OFFICE, 'day', d('2026-09-30'), []), 1);
});

test('границы периода сброса', () => {
  assert.deepEqual(periodRange('day', d('2026-02-05')), { from: '2026-02-05', to: '2026-02-05' });
  assert.deepEqual(periodRange('month', d('2026-02-05')), { from: '2026-02-01', to: '2026-02-28' });
  assert.deepEqual(periodRange('month', d('2028-02-05')), { from: '2028-02-01', to: '2028-02-29' });
  assert.deepEqual(periodRange('year', d('2026-02-05')), { from: '2026-01-01', to: '2026-12-31' });
  assert.equal(periodRange('never', d('2026-02-05')).from, '0001-01-01');
});

test('строгий режим: день и месяц в номере совпадают с датой документа', () => {
  assert.equal(matchesDate(OFFICE, '30-4/09/07', d('2026-09-30')), true);
  assert.equal(matchesDate(OFFICE, '30-4/09/07', d('2026-10-30')), false);
  assert.equal(matchesDate(OFFICE, '29-4/09/07', d('2026-09-30')), false);
  assert.equal(matchesDate(OFFICE, 'Э-1', d('2026-09-30')), false);
  assert.equal(matchesDate('{N}', '5', d('2026-09-30')), true, 'в шаблоне нет дат — проверять нечего');
});

test('негодные шаблоны отклоняются понятным текстом', () => {
  const bad = (p: string, re: RegExp) => assert.throws(() => compilePattern(p), re, p);
  bad('', /пустой/);
  bad('{DD}/{MM}', /порядкового номера/);
  bad('{N}-{N}', /одна метка/);
  bad('{DD}{N}', /нужен знак/);
  bad('{D}{N}', /нужен знак/);
  bad('{X}-{N}', /Неизвестная метка/);
  bad('{N}'.repeat(2).replace('}{', '}-{') + 'x'.repeat(40), /длиннее/);
  assert.doesNotThrow(() => compilePattern('{N}'));
});

test('даты: настоящие читаются, невозможные — нет', () => {
  assert.deepEqual(dateParts('2026-02-28'), { y: 2026, m: 2, d: 28 });
  assert.equal(dateParts('2026-02-30'), null);
  assert.equal(dateParts('вчера'), null);
});

test('части номера вокруг порядкового и занятые порядковые на дату', async () => {
  const { numberAround, takenSequences } = await import('./numbering.js');
  assert.deepEqual(numberAround(OFFICE, d('2026-08-05')), { prefix: '05-', suffix: '/08/07' });
  assert.deepEqual(numberAround('№{N}', d('2026-08-05')), { prefix: '№', suffix: '' });
  assert.deepEqual(numberAround('{YYYY}/{N}', d('2026-08-05')), { prefix: '2026/', suffix: '' });
  const taken = ['05-1/08/07', '05-2/08/07', '05-2/08/07', '06-3/08/07', 'чужой', '05-7/09/07'];
  assert.deepEqual(takenSequences(OFFICE, 'day', d('2026-08-05'), taken), [1, 2], 'другой день, другой месяц и чужие строки не считаются');
});
