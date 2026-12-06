import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  averageAnnualMileageK,
  bodyKindOf,
  combinedWearPct,
  computeValuation,
  functionalWear,
  laborMarkupPct,
  marketValue,
  priceWearPct,
  type ValuationInput,
} from '../../../src/modules/reports/reports.valuation';

/**
 * Shared cases (also checked by the frontend copy of the formulas). Expected
 * values were verified by hand against MBS-15 and the sample conclusions.
 */
const casesPath = path.resolve(__dirname, '../../fixtures/valuation-cases.json');
type Case = {
  id: string;
  title: string;
  input: Record<string, unknown>;
  expected: Record<string, unknown>;
};
const cases: Case[] = JSON.parse(readFileSync(casesPath, 'utf8'));

describe('computeValuation: shared cases', () => {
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

  it('matches the hand-checked key numbers of the sample conclusions', () => {
    const byId = Object.fromEntries(cases.map((c) => [c.id, c.expected]));
    expect(byId.malibu_2022_doc).toMatchObject({
      physicalCalcPct: 23.1,
      functionalPct: 8,
      vehicleWearPct: 29.25,
    });
    expect(byId.cobalt_2023_in_production).toMatchObject({
      averagePrice: 131_000_000,
      marketPrice: 124_450_000,
      vehicleWearPct: 14.76,
    });
    expect(byId.nexia2_2008_discontinued).toMatchObject({
      physicalCalcPct: 90,
      vehicleWearPct: 92,
      partsWearPct: 50,
      laborMarkupPct: 20,
    });
  });
});

describe('MBS-15 building blocks', () => {
  it('functional wear: 2% per year up to 10 years, then 20%, plus factors', () => {
    const base = {
      productionStopped: true,
      valuationYear: 2026,
      partsDiscontinued: false,
      priorAccidents: false,
      manyOwners: false,
    };
    expect(functionalWear({ ...base, stopYear: 2022 }).pct).toBe(8);
    expect(functionalWear({ ...base, stopYear: 2016 }).pct).toBe(20);
    expect(functionalWear({ ...base, stopYear: 2010 }).pct).toBe(20);
    expect(
      functionalWear({
        ...base,
        stopYear: 2024,
        partsDiscontinued: true,
        priorAccidents: true,
        manyOwners: true,
      }).pct,
    ).toBe(4 + 20 + 5 + 5);
    expect(functionalWear({ ...base, productionStopped: false, stopYear: 2010 }).pct).toBe(0);
  });

  it('combined and price wear stay below 100%', () => {
    expect(combinedWearPct(90, 20, 20)).toBe(93.6);
    expect(combinedWearPct(100, 100, 100)).toBe(99.99);
    expect(priceWearPct(100, 0)).toBe(99.99);
    expect(priceWearPct(100, 120)).toBe(0);
  });

  it('labour markup: >5 to 8 years 10%, over 8 years 20%', () => {
    expect([5, 6, 8, 9].map(laborMarkupPct)).toEqual([0, 10, 10, 20]);
  });

  it('market value needs the minimum number of analogs', () => {
    expect(marketValue([1, 2, null], 95, 3).marketPrice).toBeNull();
    expect(marketValue([100, 200, null], 90, 2)).toEqual({
      prices: [100, 200],
      averagePrice: 150,
      marketPrice: 135,
    });
  });

  it('average annual mileage follows appendix 9', () => {
    const p = { usage: 'private' as const };
    expect(averageAnnualMileageK({ ...p, bodyKind: 'closed', lengthM: 4.48, ageYears: 3, isLocal: true })).toBe(19.5);
    expect(averageAnnualMileageK({ ...p, bodyKind: 'closed', lengthM: 4.5, ageYears: 7, isLocal: true })).toBe(14.7);
    expect(averageAnnualMileageK({ ...p, bodyKind: 'suv', lengthM: 4.4, ageYears: 2, isLocal: true })).toBe(15.1);
    expect(averageAnnualMileageK({ ...p, bodyKind: 'suv', lengthM: 4.4, ageYears: 2, isLocal: false })).toBe(21.0);
    expect(averageAnnualMileageK({ bodyKind: 'closed', lengthM: 4.4, ageYears: 2, isLocal: true, usage: 'company' })).toBe(35);
  });

  it('maps form body types to appendix 9 kinds', () => {
    expect(['Седан', 'Внедорожник (SUV)', 'Кроссовер', 'Микроавтобус', 'Пикап', 'Купе', 'Кабриолет'].map(bodyKindOf)).toEqual([
      'closed',
      'suv',
      'suv',
      'mpv',
      'pickup',
      'coupe',
      'open',
    ]);
  });
});
