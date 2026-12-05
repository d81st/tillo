import assert from 'node:assert/strict';
import { test } from 'node:test';
import { amountInWords, formatDecimal, formatMoney, formatRuDate, formatUzDate, numberToWordsRu, numberToWordsUz } from './words.js';

/** Узбекские примеры — те же, что в тестах AvtoExpert Pro (`docFormat.test.ts`): перенос не должен менять ни одной строки заключения */

test('даты по-узбекски и по-русски; строка читается без сдвига часового пояса', () => {
  assert.equal(formatUzDate(new Date('2026-05-11T00:00:00')), '2026 йил 11-май');
  assert.equal(formatUzDate(new Date('2026-01-05T00:00:00')), '2026 йил 05-январь');
  assert.equal(formatUzDate('2026-05-11'), '2026 йил 11-май');
  assert.equal(formatUzDate('2026-12-31T23:59:59Z'), '2026 йил 31-декабрь');
  assert.equal(formatUzDate(null), '');
  assert.equal(formatUzDate('not a date'), '');
  assert.equal(formatUzDate('2026-13-05'), '');
  assert.equal(formatRuDate('2026-05-11'), '11 мая 2026 г.');
  assert.equal(formatRuDate('2026-03-01'), '1 марта 2026 г.');
  assert.equal(formatRuDate(undefined), '');
});

test('деньги и дробные числа', () => {
  assert.equal(formatMoney(319620), '319 620');
  assert.equal(formatMoney(1000000), '1 000 000');
  assert.equal(formatMoney(999), '999');
  assert.equal(formatMoney(-1500), '-1 500');
  assert.equal(formatMoney(null), '0');
  assert.equal(formatMoney(12.6), '13');
  assert.equal(formatDecimal(2.35), '2,35');
  assert.equal(formatDecimal(2), '2');
  assert.equal(formatDecimal(1.005), '1');
  assert.equal(formatDecimal(undefined), '0');
});

test('числа прописью по-узбекски (кириллица)', () => {
  assert.equal(numberToWordsUz(847280), 'саккиз юз қирқ етти минг икки юз саксон');
  assert.equal(numberToWordsUz(0), 'нол');
  assert.equal(numberToWordsUz(1000), 'минг');
  assert.equal(numberToWordsUz(2001), 'икки минг бир');
  assert.equal(numberToWordsUz(100), 'юз');
  assert.equal(numberToWordsUz(1500000), 'бир миллион беш юз минг');
  assert.equal(numberToWordsUz(15), 'ўн беш');
});

test('числа прописью по-русски: род тысяч, исключения 11–14, миллионы', () => {
  const cases: Array<[number, string]> = [
    [0, 'ноль'],
    [1, 'один'],
    [2, 'два'],
    [10, 'десять'],
    [11, 'одиннадцать'],
    [21, 'двадцать один'],
    [100, 'сто'],
    [115, 'сто пятнадцать'],
    [1000, 'одна тысяча'],
    [2000, 'две тысячи'],
    [5000, 'пять тысяч'],
    [11000, 'одиннадцать тысяч'],
    [14000, 'четырнадцать тысяч'],
    [21000, 'двадцать одна тысяча'],
    [22000, 'двадцать две тысячи'],
    [101000, 'сто одна тысяча'],
    [1001, 'одна тысяча один'],
    [1_000_000, 'один миллион'],
    [2_000_000, 'два миллиона'],
    [5_000_000, 'пять миллионов'],
    [11_000_000, 'одиннадцать миллионов'],
    [1_234_567, 'один миллион двести тридцать четыре тысячи пятьсот шестьдесят семь'],
    [847_280, 'восемьсот сорок семь тысяч двести восемьдесят'],
    [2_000_000_000, 'два миллиарда'],
    [-250, 'минус двести пятьдесят'],
  ];
  for (const [n, words] of cases) assert.equal(numberToWordsRu(n), words, String(n));
});

test('сумма прописью: сум, заглавная буква, оба языка', () => {
  assert.equal(amountInWords(500000), 'пятьсот тысяч сум');
  assert.equal(amountInWords(500000, 'ru', true), 'Пятьсот тысяч сум');
  assert.equal(amountInWords(21000, 'ru'), 'двадцать одна тысяча сум');
  assert.equal(amountInWords(0), 'ноль сум');
  assert.equal(amountInWords(500000, 'uz'), 'беш юз минг сўм');
  assert.equal(amountInWords(847280, 'uz', true), 'Саккиз юз қирқ етти минг икки юз саксон сўм');
  assert.equal(amountInWords(-1000, 'uz'), 'манфий минг сўм');
});
