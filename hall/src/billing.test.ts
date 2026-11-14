import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { chargeFor, costOfPlay, minuteOfDay, minutesForAmount, packageMinutes, packageOnSale, playedMinutes, priceForMinutes, rateAt, roundUp, type Package, type Tariff } from './billing.js';

const TZ = 300; // Ташкент
const MIN = 60_000;
/** Момент по часам клуба: день и «ЧЧ:ММ» */
const at = (hhmm: string, day = 0): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return Date.UTC(2026, 10, 16 + day, h, m) - TZ * MIN;
};

const flat: Tariff = { zone: '', hourlyRate: 12_000, bands: [] };
/** Днём 10 000, вечером 15 000, ночью (через полночь) 8 000 */
const banded: Tariff = {
  zone: 'VIP',
  hourlyRate: 10_000,
  bands: [
    { from: 18 * 60, to: 23 * 60, hourlyRate: 15_000 },
    { from: 23 * 60, to: 8 * 60, hourlyRate: 8_000 },
  ],
};

describe('расчёт времени и денег', () => {
  test('минута суток считается по часам клуба, промежуток через полночь работает', () => {
    assert.equal(minuteOfDay(at('00:00'), TZ), 0);
    assert.equal(minuteOfDay(at('23:59'), TZ), 1439);
    assert.equal(rateAt(banded, 12 * 60), 10_000);
    assert.equal(rateAt(banded, 18 * 60), 15_000);
    assert.equal(rateAt(banded, 22 * 60 + 59), 15_000);
    assert.equal(rateAt(banded, 23 * 60), 8_000);
    assert.equal(rateAt(banded, 3 * 60), 8_000);
    assert.equal(rateAt(banded, 8 * 60), 10_000);
  });

  test('цена купленного времени: округление вверх до 100 сум, смена тарифа посреди покупки', () => {
    assert.equal(roundUp(0), 0);
    assert.equal(roundUp(12_001), 12_100);
    assert.equal(priceForMinutes(flat, at('12:00'), 60, TZ), 12_000);
    assert.equal(priceForMinutes(flat, at('12:00'), 25, TZ), 5_000);
    assert.equal(priceForMinutes(flat, at('12:00'), 1, TZ), 200);
    // 17:30–18:30: полчаса по 10 000 и полчаса по 15 000
    assert.equal(priceForMinutes(banded, at('17:30'), 60, TZ), 12_500);
    // 22:30–00:30: полчаса вечерних и полтора часа ночных
    assert.equal(priceForMinutes(banded, at('22:30'), 120, TZ), 7_500 + 12_000);
  });

  test('«по сумме»: сколько минут на деньги, с учётом смены тарифа', () => {
    assert.equal(minutesForAmount(flat, at('12:00'), 12_000, TZ), 60);
    assert.equal(minutesForAmount(flat, at('12:00'), 5_000, TZ), 25);
    assert.equal(minutesForAmount(flat, at('12:00'), 100, TZ), 0);
    // С 17:30 на 12 500: полчаса дневных (5 000) и полчаса вечерних (7 500)
    assert.equal(minutesForAmount(banded, at('17:30'), 12_500, TZ), 60);
    // Купленные минуты не стоят дороже суммы
    for (const amount of [1_000, 7_300, 20_000, 55_500]) {
      const m = minutesForAmount(banded, at('21:10'), amount, TZ);
      assert.ok(priceForMinutes(banded, at('21:10'), m, TZ) <= roundUp(amount), `${amount} → ${m} мин`);
    }
    // Бесплатный тариф не уводит в бесконечность
    assert.equal(minutesForAmount({ zone: '', hourlyRate: 0, bands: [] }, at('12:00'), 1_000, TZ, 600), 600);
  });

  test('сыгранное: начатая минута оплачивается, паузы не считаются', () => {
    const t0 = at('12:00');
    assert.equal(playedMinutes([{ from: t0, to: t0 }], t0), 0);
    assert.equal(playedMinutes([{ from: t0, to: t0 + 1_000 }], t0), 1);
    assert.equal(playedMinutes([{ from: t0, to: t0 + 60 * MIN }], t0), 60);
    assert.equal(playedMinutes([{ from: t0, to: null }], t0 + 60 * MIN + 1), 61);
    // 10 минут, пауза 30 минут, ещё 5 минут — 15 минут игры
    const paused = [
      { from: t0, to: t0 + 10 * MIN },
      { from: t0 + 40 * MIN, to: t0 + 45 * MIN },
    ];
    assert.equal(playedMinutes(paused, t0 + 50 * MIN), 15);
    assert.equal(costOfPlay(flat, paused, t0 + 50 * MIN, TZ), 3_000);
    // Неполные минуты двух отрезков складываются: 30 с + 30 с — одна минута, а не две
    const halves = [
      { from: t0, to: t0 + 30_000 },
      { from: t0 + 10 * MIN, to: t0 + 10 * MIN + 30_000 },
    ];
    assert.equal(playedMinutes(halves, t0 + 20 * MIN), 1);
    assert.equal(costOfPlay(flat, halves, t0 + 20 * MIN, TZ), 200);
  });

  test('сыгранное по тарифу с промежутками: минута стоит по цене времени, когда она началась', () => {
    // 17:50–18:10: десять минут по 10 000 и десять по 15 000
    const seg = [{ from: at('17:50'), to: at('18:10') }];
    assert.equal(Math.round(costOfPlay(banded, seg, at('18:10'), TZ)), Math.round((10 * 10_000 + 10 * 15_000) / 60));
    // Сыграл до паузы днём, продолжил ночью
    const split = [
      { from: at('17:00'), to: at('17:30') },
      { from: at('23:30'), to: at('00:00', 1) },
    ];
    assert.equal(costOfPlay(banded, split, at('00:00', 1), TZ), 5_000 + 4_000);
  });

  test('сколько взять при завершении: целиком — купленное, раньше — сыгранное, но не дороже купленного', () => {
    const t0 = at('12:00');
    const play = (minutes: number) => [{ from: t0, to: t0 + minutes * MIN }];
    const base = { tariff: flat, tzOffsetMin: TZ };
    // Купил час за 12 000, сыграл весь
    assert.equal(chargeFor({ ...base, paid: 12_000, plannedMinutes: 60, segments: play(60), now: t0 + 60 * MIN }), 12_000);
    // Ушёл через 20 минут — 4 000
    assert.equal(chargeFor({ ...base, paid: 12_000, plannedMinutes: 60, segments: play(20), now: t0 + 20 * MIN }), 4_000);
    // Пакет 3 часа за 25 000 (по тарифу было бы 36 000): ушёл через 2,5 часа — не дороже пакета
    assert.equal(chargeFor({ ...base, paid: 25_000, plannedMinutes: 180, segments: play(150), now: t0 + 150 * MIN }), 25_000);
    // …а через полчаса — по тарифу
    assert.equal(chargeFor({ ...base, paid: 25_000, plannedMinutes: 180, segments: play(30), now: t0 + 30 * MIN }), 6_000);
    // Без лимита — сыгранное по тарифу, с округлением вверх
    assert.equal(chargeFor({ ...base, paid: null, plannedMinutes: null, segments: play(61), now: t0 + 61 * MIN }), 12_200);
    assert.equal(chargeFor({ ...base, paid: null, plannedMinutes: null, segments: play(0), now: t0 }), 0);
  });

  test('пакеты: когда продаётся и на сколько минут', () => {
    const three: Package = { id: 1, name: '3 часа', zone: '', minutes: 180, untilMinute: null, price: 25_000, saleFrom: null, saleTo: null };
    const night: Package = { id: 2, name: 'Ночь', zone: '', minutes: null, untilMinute: 8 * 60, price: 30_000, saleFrom: 22 * 60, saleTo: 2 * 60 };
    assert.equal(packageOnSale(three, at('15:00'), TZ), true);
    assert.equal(packageMinutes(three, at('15:00'), TZ), 180);
    assert.equal(packageOnSale(night, at('21:59'), TZ), false);
    assert.equal(packageOnSale(night, at('22:00'), TZ), true);
    assert.equal(packageOnSale(night, at('01:30', 1), TZ), true);
    assert.equal(packageOnSale(night, at('02:00', 1), TZ), false);
    // Купили в 23:00 — до 08:00 девять часов; в 01:30 — шесть с половиной
    assert.equal(packageMinutes(night, at('23:00'), TZ), 9 * 60);
    assert.equal(packageMinutes(night, at('01:30', 1), TZ), 6 * 60 + 30);
  });
});
