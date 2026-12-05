import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { EMPTY_DETAILS, fillDetails, repriceDetails, totalsOf, type CaseDetails } from './valuation.details.js';

/** Те же золотые примеры оценки, что у формул: данные дела → итоги должны давать те же числа, что прямой расчёт */
type Case = { id: string; input: Record<string, unknown>; expected: Record<string, unknown> };
const cases: Case[] = JSON.parse(readFileSync(new URL('./fixtures/valuation-cases.json', import.meta.url), 'utf8'));

/** Вход формул из примера → данные дела */
function detailsOf(i: Record<string, unknown>): CaseDetails {
  return {
    ...EMPTY_DETAILS,
    valuationOn: String(i.valuationDate),
    bodyType: String(i.bodyType ?? ''),
    odometerStatus: i.odometerFaulty ? 'Неисправен' : 'Исправен',
    productionStatus: i.productionStopped ? 'Снят с производства' : 'В производстве',
    productionStopYear: (i.productionStopYear as number | null) ?? null,
    analogs: ((i.analogPrices as Array<number | null>) ?? []).map((price) => ({ mileage: null, price, source: '' })),
    bargainPct: (i.bargainPct as number | null) ?? null,
    factoryPrice: (i.newPrice as number | null) ?? null,
    carClass: (i.carClass as CaseDetails['carClass']) ?? null,
    carLengthM: (i.lengthM as number | null) ?? null,
    isLocal: i.isLocal as boolean,
    usageType: i.usage as CaseDetails['usageType'],
    regionType: i.region as CaseDetails['regionType'],
    partsDiscontinued: i.partsDiscontinued as boolean,
    priorAccidents: i.priorAccidents as boolean,
    manyOwners: i.manyOwners as boolean,
    economicWearPct: (i.economicWearPct as number | null) ?? 0,
    manualWearPct: (i.manualPhysicalWearPct as number | null) ?? null,
  };
}

for (const c of cases) {
  test(`итоги по данным дела совпадают с прямым расчётом: ${c.id}`, () => {
    const i = c.input;
    const t = totalsOf({ carYear: i.carYear as number, mileage: (i.mileageKm as number | null) ?? null, receivedOn: '2026-01-01' }, detailsOf(i));
    assert.equal(t.valuation.vehicleWearPct, c.expected.vehicleWearPct);
    assert.equal(t.valuation.partsWearPct, c.expected.partsWearPct);
    assert.equal(t.valuation.laborMarkupPct, c.expected.laborMarkupPct);
    assert.equal(t.marketPrice, c.expected.marketPrice ?? 0);
    assert.equal(t.averagePrice, c.expected.averagePrice ?? 0);
  });
}

test('итог заключения: работы по нормам, окраска, запчасти с износом, материалы — посчитано вручную', () => {
  // Malibu 2022, снята с производства: износ автомобиля 29,25%, значит и запчасти — со скидкой 29,25%; машине 4 года — надбавки нет
  const malibu = cases.find((c) => c.id === 'malibu_2022_doc')!;
  const d: CaseDetails = {
    ...detailsOf(malibu.input),
    hourlyRate: 100_000,
    // 2 ч × 1 × 100 000 = 200 000: цена в строке игнорируется, пока есть часы
    works: [{ name: 'Капот — ремонт №2', kind: 'repair', hours: 2, qty: 1, normN: 658, price: 1 }],
    // 1,5 ч × 100 000 = 150 000 и полировка 0,5 ч × 100 000 = 50 000
    paint: [{ name: 'Капот — окраска', paintHours: 1.5, polishHours: 0.5, paintPrice: 5, polishPrice: 5 }],
    parts: [{ name: 'Фара', qty: 2, price: 1_000_000 }],
    // 0,6 × 100 000 = 60 000
    materials: [{ name: 'Грунтовка', qty: 0.6, unit: 'кг', price: 100_000 }],
  };
  const t = totalsOf({ carYear: 2022, mileage: 60_000, receivedOn: '2026-01-01' }, d);
  assert.equal(t.repairTotal, 200_000);
  assert.equal(t.paintTotal, 200_000);
  assert.equal(t.laborMarkupPct, 0);
  assert.equal(t.worksTotal, 400_000);
  assert.equal(t.sparePartsTotal, 2_000_000);
  assert.equal(t.sparePartsWithWear, 1_415_000); // 2 000 000 × (1 − 0,2925)
  assert.equal(t.materialsTotal, 60_000);
  assert.equal(t.tqyAmount, 0);
  assert.equal(t.grandTotal, 400_000 + 1_415_000 + 60_000);
});

test('надбавка к ремонту для машин старше 5 лет не касается окраски', () => {
  const nexia = cases.find((c) => c.id === 'nexia2_2008_discontinued')!;
  const d: CaseDetails = { ...detailsOf(nexia.input), hourlyRate: 50_000, works: [{ name: 'Крыло — ремонт', kind: 'repair', hours: 4, qty: 1, normN: null, price: 0 }], paint: [{ name: 'Крыло — окраска', paintHours: 2, polishHours: null, paintPrice: 0, polishPrice: 0 }] };
  const t = totalsOf({ carYear: 2008, mileage: null, receivedOn: '2026-09-30' }, d);
  assert.equal(t.repairTotal, 200_000);
  assert.equal(t.laborMarkupPct, 20);
  assert.equal(t.laborMarkupSum, 40_000);
  assert.equal(t.paintTotal, 100_000);
  assert.equal(t.worksTotal, 340_000);
});

test('пересчёт сумм: ручные суммы без часов не трогаем, часы всегда пересчитываем', () => {
  const d = repriceDetails({
    ...EMPTY_DETAILS,
    hourlyRate: 80_000,
    works: [
      { name: 'С часами', kind: 'repair', hours: 1.25, qty: 2, normN: null, price: 999 },
      { name: 'Ручная сумма', kind: 'removal', hours: null, qty: 1, normN: null, price: 123_000 },
    ],
    paint: [{ name: 'Дверь', paintHours: null, polishHours: 0.5, paintPrice: 77_000, polishPrice: 1 }],
  });
  assert.deepEqual(d.works.map((w) => w.price), [200_000, 123_000]);
  assert.deepEqual([d.paint[0].paintPrice, d.paint[0].polishPrice], [77_000, 40_000]);
});

test('сохранённые данные неполные — недостающее заполняется пустым', () => {
  const d = fillDetails({ carColor: 'Белый', works: [] });
  assert.equal(d.carColor, 'Белый');
  assert.deepEqual(d.analogs, []);
  assert.equal(d.hourlyRate, null);
  assert.deepEqual(fillDetails(null), EMPTY_DETAILS);
});
