import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { averageAnnualMileageK, bodyKindOf, combinedWearPct, computeValuation, functionalWear, laborMarkupPct, marketValue, priceWearPct, type ValuationInput } from './valuation.mbs15.js';
import { workAmount } from './valuation.works.js';

/**
 * Золотые примеры оценки — те же, что в AvtoExpert Pro (`valuation-cases.json`): проверены вручную по методике MBS-15 и
 * образцам заключений. Теперь они проверяют единственный исходник формул, которым пользуются и сервер, и экран.
 */
type Case = { id: string; title: string; input: Record<string, unknown>; expected: Record<string, unknown> };
const cases: Case[] = JSON.parse(readFileSync(new URL('./fixtures/valuation-cases.json', import.meta.url), 'utf8'));

for (const c of cases) {
  test(`оценка: ${c.id}`, () => {
    const v = computeValuation({ ...(c.input as unknown as ValuationInput), valuationDate: new Date(String(c.input.valuationDate)) });
    assert.deepEqual(
      {
        ageYears: v.ageYears,
        avgAnnualMileageK: v.avgAnnualMileageK,
        mileageByMethodKm: v.mileageByMethodKm,
        averagePrice: v.market.averagePrice,
        marketPrice: v.market.marketPrice,
        physicalCalcPct: v.physical?.pct ?? null,
        mileageWearPct: v.physical?.mileagePct ?? null,
        physicalPct: v.physicalPct,
        functionalPct: v.functional.pct,
        wearMethod: v.wearMethod,
        vehicleWearPct: v.vehicleWearPct,
        partsWearPct: v.partsWearPct,
        manualAllowed: v.manualAllowed,
        laborMarkupPct: v.laborMarkupPct,
      },
      c.expected,
    );
  });
}

test('ключевые числа образцов заключений, проверенные вручную', () => {
  const byId = Object.fromEntries(cases.map((c) => [c.id, c.expected]));
  const part = (id: string, want: Record<string, unknown>) => {
    for (const [k, val] of Object.entries(want)) assert.equal((byId[id] as Record<string, unknown>)[k], val, `${id}.${k}`);
  };
  part('malibu_2022_doc', { physicalCalcPct: 23.1, functionalPct: 8, vehicleWearPct: 29.25 });
  part('cobalt_2023_in_production', { averagePrice: 131_000_000, marketPrice: 124_450_000, vehicleWearPct: 14.76 });
  part('nexia2_2008_discontinued', { physicalCalcPct: 90, vehicleWearPct: 92, partsWearPct: 50, laborMarkupPct: 20 });
});

test('функциональный износ: 2% в год до 10 лет, потом 20%, плюс факторы', () => {
  const base = { productionStopped: true, valuationYear: 2026, partsDiscontinued: false, priorAccidents: false, manyOwners: false };
  assert.equal(functionalWear({ ...base, stopYear: 2022 }).pct, 8);
  assert.equal(functionalWear({ ...base, stopYear: 2016 }).pct, 20);
  assert.equal(functionalWear({ ...base, stopYear: 2010 }).pct, 20);
  assert.equal(functionalWear({ ...base, stopYear: 2024, partsDiscontinued: true, priorAccidents: true, manyOwners: true }).pct, 4 + 20 + 5 + 5);
  assert.equal(functionalWear({ ...base, productionStopped: false, stopYear: 2010 }).pct, 0);
});

test('накопленный износ и износ по ценам — меньше 100%', () => {
  assert.equal(combinedWearPct(90, 20, 20), 93.6);
  assert.equal(combinedWearPct(100, 100, 100), 99.99);
  assert.equal(priceWearPct(100, 0), 99.99);
  assert.equal(priceWearPct(100, 120), 0);
});

test('надбавка к нормам времени: свыше 5 до 8 лет 10%, свыше 8 лет 20%', () => {
  assert.deepEqual([5, 6, 8, 9].map(laborMarkupPct), [0, 10, 10, 20]);
});

test('рыночная стоимость требует минимум аналогов', () => {
  assert.equal(marketValue([1, 2, null], 95, 3).marketPrice, null);
  assert.deepEqual(marketValue([100, 200, null], 90, 2), { prices: [100, 200], averagePrice: 150, marketPrice: 135 });
});

test('средний годовой пробег — приложение 9', () => {
  const p = { usage: 'private' as const };
  assert.equal(averageAnnualMileageK({ ...p, bodyKind: 'closed', lengthM: 4.48, ageYears: 3, isLocal: true }), 19.5);
  assert.equal(averageAnnualMileageK({ ...p, bodyKind: 'closed', lengthM: 4.5, ageYears: 7, isLocal: true }), 14.7);
  assert.equal(averageAnnualMileageK({ ...p, bodyKind: 'suv', lengthM: 4.4, ageYears: 2, isLocal: true }), 15.1);
  assert.equal(averageAnnualMileageK({ ...p, bodyKind: 'suv', lengthM: 4.4, ageYears: 2, isLocal: false }), 21.0);
  assert.equal(averageAnnualMileageK({ bodyKind: 'closed', lengthM: 4.4, ageYears: 2, isLocal: true, usage: 'company' }), 35);
});

test('тип кузова из формы → вид кузова для приложения 9', () => {
  assert.deepEqual(['Седан', 'Внедорожник (SUV)', 'Кроссовер', 'Микроавтобус', 'Пикап', 'Купе', 'Кабриолет'].map(bodyKindOf), ['closed', 'suv', 'suv', 'mpv', 'pickup', 'coupe', 'open']);
});

test('сумма работы: часы × количество × нормо-час, до сума; пустое поле — 0', () => {
  assert.equal(workAmount(2.35, 2, 60_000), 282_000);
  assert.equal(workAmount(1.5, null, 50_000), 75_000);
  assert.equal(workAmount(0, 3, 50_000), 0);
  assert.equal(workAmount(1, 1, null), 0);
  assert.equal(workAmount(0.333, 1, 1000), 333);
});
