import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { carModelInfo } from '@/constants/carModels';
import { calcGrandTotal } from '@/features/reports/lib/calculations';
import { defaultStep3, toApiStep3 } from '@/features/reports/lib/reportMapper';
import { computeValuation, type ValuationInput } from '@/features/reports/lib/valuation';
import {
  MAX_ANALOG_MILEAGE,
  MAX_CAR_LENGTH_M,
  MIN_ANALOG_PRICE,
  MIN_CAR_LENGTH_M,
  step3Schema,
} from '@/features/reports/schema/step3.schema';

/**
 * The frontend keeps a copy of the MBS-15 formulas for live calculation. It must
 * give exactly the same results as the backend on the shared cases.
 */
const casesPath = path.resolve(__dirname, '../../../../backend/tests/fixtures/valuation-cases.json');
type Case = { id: string; input: Record<string, unknown>; expected: Record<string, unknown> };
const cases: Case[] = JSON.parse(readFileSync(casesPath, 'utf8'));

describe('границы шага 3 совпадают с сервером', () => {
  it('совпадают с сервером', () => {
    const src = readFileSync(
      path.resolve(__dirname, '../../../../backend/src/modules/reports/reports.schema.ts'),
      'utf8',
    );
    const literal = (n: number) => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '_');
    expect(src).toContain(`export const MIN_ANALOG_PRICE = ${literal(MIN_ANALOG_PRICE)};`);
    expect(src).toContain(`export const MAX_ANALOG_MILEAGE = ${literal(MAX_ANALOG_MILEAGE)};`);
    expect(src).toContain(`export const MIN_CAR_LENGTH_M = ${MIN_CAR_LENGTH_M};`);
    expect(src).toContain(`export const MAX_CAR_LENGTH_M = ${MAX_CAR_LENGTH_M};`);
    expect(src).toMatch(/economicWearPct:[\s\S]*?MAX_ECONOMIC_WEAR_PCT/);
  });
});

describe('frontend valuation copy matches the backend cases', () => {
  it.each(cases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    const v = computeValuation({
      ...(c.input as unknown as ValuationInput),
      valuationDate: new Date(String(c.input.valuationDate)),
    });
    expect({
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
    }).toEqual(c.expected);
  });

  it('the two copies of valuation.ts have the same code', () => {
    // Line width and trailing commas differ between the packages. Parentheses
    // stay in the comparison: they change the order of operations.
    const strip = (file: string) =>
      readFileSync(path.resolve(__dirname, file), 'utf8')
        .replace(/\/\*\*[\s\S]*?\*\//, '')
        .replace(/\s+/g, '')
        .replace(/,(?=[\])}])/g, '');
    expect(strip('../../../src/features/reports/lib/valuation.ts')).toBe(
      strip('../../../../backend/src/modules/reports/reports.valuation.ts'),
    );
  });
});

describe('step 3 defaults and API mapping', () => {
  it('prefills class, length and origin from the car model', () => {
    expect(defaultStep3('Chevrolet Cobalt')).toMatchObject({
      car_class: 'D',
      car_length_m: 4.48,
      is_local: true,
      region_type: '200k_1m',
      bargain_pct: 95,
    });
    expect(carModelInfo('gentra')?.carClass).toBe('D');
    expect(carModelInfo('Kia Rio')?.isLocal).toBe(false);
    expect(defaultStep3('Неизвестная модель').car_class).toBeUndefined();
  });

  it('sends the new valuation fields and clears empty optional ones', () => {
    const api = toApiStep3({ ...defaultStep3('Chevrolet Cobalt'), bargain_pct: 92 });
    expect(api).toMatchObject({
      bargainPct: 92,
      carClass: 'D',
      isLocal: true,
      usageType: 'private',
      regionType: '200k_1m',
      manualWearPct: null,
      productionStopYear: null,
    });
    expect(api).not.toHaveProperty('depreciationPct');
  });
});

describe('step 3 schema (MBS-15 rules)', () => {
  const inProduction = {
    ...defaultStep3('Chevrolet Cobalt'),
    analog1_mileage: 30000,
    analog1_price: 130_000_000,
    analog2_mileage: 36000,
    analog2_price: 131_000_000,
    analog3_mileage: 35000,
    analog3_price: 132_000_000,
    factory_price: 146_000_000,
  };
  const messages = (data: unknown) => {
    const r = step3Schema.safeParse(data);
    return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
  };

  it('accepts a complete in-production case', () => {
    expect(messages(inProduction)).toEqual([]);
  });

  it('needs 3 analogs for a local car, 2 for an import', () => {
    const two = { ...inProduction, analog3_price: 0, analog3_mileage: 0 };
    expect(messages(two)).toEqual([
      'analog3_price: Для модели в производстве нужно не меньше 3 аналогов',
    ]);
    expect(messages({ ...two, is_local: false })).toEqual([]);
  });

  it('flags swapped price and mileage (the Cobalt sample error)', () => {
    const swapped = { ...inProduction, analog1_mileage: 130_000_000, analog1_price: 35_000 };
    expect(messages(swapped)).toEqual([
      'analog1_price: Слишком низкая цена: проверьте, не перепутаны ли цена и пробег',
      'analog1_mileage: Слишком большой пробег: проверьте, не перепутаны ли поля',
    ]);
  });

  it('a discontinued model needs the stop year, not analogs or the new price', () => {
    const stopped = {
      ...defaultStep3('Daewoo Nexia'),
      production_status: 'Снят с производства' as const,
    };
    expect(messages(stopped)).toEqual(['production_stop_year: Укажите год снятия с производства']);
    expect(messages({ ...stopped, production_stop_year: 2016 })).toEqual([]);
  });

  it('manual wear needs a condition and must fit its range', () => {
    const base = {
      ...defaultStep3('Daewoo Nexia'),
      production_status: 'Снят с производства' as const,
      production_stop_year: 2016,
    };
    expect(messages({ ...base, manual_wear_pct: 50 })).toEqual([
      'wear_condition: Выберите техническое состояние',
    ]);
    expect(messages({ ...base, manual_wear_pct: 50, wear_condition: 'good' })).toEqual([]);
    expect(messages({ ...base, manual_wear_pct: 30, wear_condition: 'good' })).toEqual([
      'manual_wear_pct: Для этого состояния износ от 35 до 50%',
    ]);
  });
});

describe('totals with labour markup and parts wear', () => {
  it('adds the markup to repair works only and applies parts wear', () => {
    const t = calcGrandTotal({
      hourlyRate: 50_000,
      repairWorks: [{ part_name: 'Капот', kind: 'repair', hours: 1, qty: 2 }],
      paintWorks: [{ part_name: 'Капот', paint_hours: 1, polish_hours: 0.2 }],
      spareParts: [{ name: 'Фара', qty: 2, price: 500_000 }],
      materials: [{ name: 'Грунт', qty: 1, price: 30_000 }],
      partsWearPct: 50,
      laborMarkupPct: 20,
    });
    expect(t).toEqual({
      repairTotal: 100_000,
      paintTotal: 60_000,
      laborMarkup: 20_000,
      totalWorks: 180_000,
      totalSparePartsFull: 1_000_000,
      totalSparePartsWithWear: 500_000,
      totalMaterials: 30_000,
      grandTotal: 710_000,
    });
  });
});
