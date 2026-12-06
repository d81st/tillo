import assert from 'node:assert/strict';
import { test } from 'node:test';
import { explainTotals, totalSlices, type ExplainInput } from './valuation.explain.js';

const money = (v: number) => `${v} сум`;
const base: ExplainInput = { marketPrice: 142_500_000, averagePrice: 150_000_000, vehicleWearPct: 52.5, partsWearPct: 50, repairTotal: 372_000, laborMarkupPct: 10, laborMarkupSum: 37_200, paintTotal: 0, worksTotal: 409_200, sparePartsTotal: 1_800_000, sparePartsWithWear: 900_000, materialsTotal: 100_000, tqyPct: null, tqyAmount: 0, grandTotal: 1_409_200 };

test('пояснения к итогам: те же числа, что в строках; полоска — только то, что входит в итог', () => {
  const lines = explainTotals(base, money);
  assert.deepEqual(lines.map((l) => l.id), ['market', 'wear', 'works', 'parts', 'materials', 'grand']);
  assert.match(lines[0].detail, /Средняя цена аналогов 150000000 сум. После коэффициента торга — 142500000 сум/);
  assert.match(lines[2].label, /с надбавкой 10%/);
  assert.match(lines[2].detail, /Надбавка за возраст 10%: 37200 сум. Она не идёт на окраску/);
  assert.match(lines[3].detail, /Без износа 1800000 сум. После износа 50% к оплате остаётся 900000 сум/);
  assert.match(lines.at(-1)!.detail, /работы 409200 сум \+ запчасти с износом 900000 сум \+ материалы 100000 сум\. Это общая сумма 1409200 сум/);
  assert.deepEqual(totalSlices(lines).map((l) => l.id), ['works', 'parts', 'materials']);
});

test('УТС добавляет строку; без данных ремонта суммы — прочерк', () => {
  const withTqy = explainTotals({ ...base, tqyPct: 12.5, tqyAmount: 1_000_000 }, money);
  assert.equal(withTqy.some((l) => l.id === 'tqy'), true);
  assert.match(withTqy.at(-1)!.detail, /УТС 1000000 сум/);
  const empty = explainTotals({ ...base, priced: false, marketPrice: null, vehicleWearPct: null }, money);
  assert.equal(empty.find((l) => l.id === 'works')!.value, '—');
  assert.equal(empty.find((l) => l.id === 'market')!.value, '—');
  assert.deepEqual(totalSlices(empty), []);
});

test('полная гибель по п. 104: ремонт от 85% рыночной стоимости', async () => {
  const { TOTAL_LOSS_PCT, repairShareOfValue } = await import('./valuation.explain.js');
  assert.equal(TOTAL_LOSS_PCT, 85);
  assert.equal(repairShareOfValue(85, 100), 85);
  assert.equal(repairShareOfValue(60, 100), 60);
  assert.equal(repairShareOfValue(60, null), null);
  assert.equal(repairShareOfValue(60, 0), null);
});
