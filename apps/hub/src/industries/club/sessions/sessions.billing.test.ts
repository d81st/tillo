import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  billableSeconds,
  calcAmount,
  calcBarTotal,
  calcMinutes,
  calcTimeCharge,
  calcTotalDue,
  discountFromPercent,
  minutesForAmount,
} from './sessions.billing.js';

const t0 = new Date('2026-01-01T10:00:00Z');
const at = (min: number, sec = 0) => new Date(t0.getTime() + min * 60000 + sec * 1000);

test('начатая минута оплачивается', () => {
  assert.equal(calcMinutes(t0, at(0)), 0);
  assert.equal(calcMinutes(t0, at(0, 1)), 1);
  assert.equal(calcMinutes(t0, at(60)), 60);
  assert.equal(calcMinutes(t0, at(60, 1)), 61);
});

test('сумма округляется вверх до 100 сум', () => {
  assert.equal(calcAmount(60, 15000), 15000);
  assert.equal(calcAmount(1, 15000), 300); // 250 → 300
  assert.equal(calcAmount(0, 15000), 0);
  assert.equal(calcAmount(90, 40000), 60000);
});

test('паузы не оплачиваются (завершённые и текущая)', () => {
  assert.equal(calcMinutes(t0, at(60), 30 * 60), 30);
  // текущая пауза с 40-й минуты
  assert.equal(calcMinutes(t0, at(60), 0, at(40)), 40);
  assert.equal(calcMinutes(t0, at(60), 10 * 60, at(40)), 30);
  assert.equal(billableSeconds(t0, at(10), 0, at(5)), 300);
});

test('режим «по сумме»: 15 000 при 30 000/час = 30 минут', () => {
  assert.equal(minutesForAmount(15000, 30000), 30);
  assert.equal(minutesForAmount(15000, 25000), 36);
  assert.equal(calcAmount(36, 25000), 15000);
});

test('сумма за время: без лимита — по факту; с лимитом — блок + перерасход', () => {
  assert.equal(calcTimeCharge({ mode: 'unlimited', minutes: 45, hourlyRate: 20000, plannedMinutes: null, fixedAmount: null }), 15000);
  // куплено 2 часа за 60 000, ушли раньше — блок оплачен целиком
  assert.equal(calcTimeCharge({ mode: 'time', minutes: 50, hourlyRate: 30000, plannedMinutes: 120, fixedAmount: 60000 }), 60000);
  // перерасход 10 минут по тарифу
  assert.equal(calcTimeCharge({ mode: 'time', minutes: 130, hourlyRate: 30000, plannedMinutes: 120, fixedAmount: 60000 }), 65000);
  // пакет «ночь» — фиксированная цена
  assert.equal(calcTimeCharge({ mode: 'package', minutes: 500, hourlyRate: 15000, plannedMinutes: 600, fixedAmount: 80000 }), 80000);
});

test('сумма бара — по чекам: одна продажа из 3 позиций не утраивается', () => {
  // Раньше SUM(s.total) шёл поверх JOIN sale_items и давал 3 × 23 000
  assert.equal(calcBarTotal([{ total: '23000' }]), 23000);
  assert.equal(calcBarTotal([{ total: 23000 }, { total: '5000' }]), 28000);
  assert.equal(calcBarTotal([]), 0);
});

test('итого к оплате: время + бар − скидка, не меньше нуля', () => {
  assert.equal(calcTotalDue(15000, 23000, 0), 38000);
  assert.equal(calcTotalDue(15000, 23000, 3800), 34200);
  assert.equal(calcTotalDue(1000, 0, 5000), 0);
});

test('скидка процентом: округление вверх до 100 и не больше базы', () => {
  assert.equal(discountFromPercent(38000, 10), 3800);
  assert.equal(discountFromPercent(38050, 10), 3900);
  assert.equal(discountFromPercent(38050, 100), 38050);
  assert.equal(discountFromPercent(38000, 0), 0);
});
