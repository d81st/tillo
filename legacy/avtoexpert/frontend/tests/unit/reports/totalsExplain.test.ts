import { describe, expect, it } from 'vitest';
import { explainTotals, totalSlices, type ExplainInput } from '@/features/reports/lib/totalsExplain';
import { formatSum } from '@/shared/lib/formatters';

const input = (patch: Partial<ExplainInput> = {}): ExplainInput => ({
  marketPrice: 10_000_000,
  averagePrice: 11_000_000,
  vehicleWearPct: 12.5,
  partsWearPct: 12.5,
  repairTotal: 100_000,
  laborMarkupPct: 10,
  laborMarkupSum: 10_000,
  paintTotal: 20_000,
  worksTotal: 130_000,
  sparePartsTotal: 1_000,
  sparePartsWithWear: 123,
  materialsTotal: 15_000,
  tqyPct: 2,
  tqyAmount: 200_000,
  grandTotal: 345_123,
  ...patch,
});

describe('пояснение итогов', () => {
  it('показывает переданные суммы и не подставляет пересчитанный износ запчастей', () => {
    const parts = explainTotals(input()).find((line) => line.id === 'parts');
    expect(parts?.value).toBe(formatSum(123));
    expect(parts?.detail).toContain(formatSum(123));
    expect(parts?.detail).toContain(formatSum(1_000));
    expect(parts?.detail).not.toContain(formatSum(875));
  });

  it('в полоску входят только положительные части ущерба', () => {
    const slices = totalSlices(explainTotals(input({ materialsTotal: 0, tqyPct: null })));
    expect(slices.map((line) => line.id)).toEqual(['works', 'parts']);
  });

  it('до шага ремонта суммы ущерба ещё не ноль', () => {
    const lines = explainTotals(input({ priced: false, worksTotal: 0, grandTotal: 0 }));
    expect(lines.find((line) => line.id === 'works')?.value).toBe('—');
    expect(totalSlices(lines)).toEqual([]);
  });

  it('общая сумма называется теми же слагаемыми, что уже показаны', () => {
    const grand = explainTotals(input()).find((line) => line.id === 'grand');
    expect(grand?.detail).toContain(formatSum(130_000));
    expect(grand?.detail).toContain(formatSum(123));
    expect(grand?.detail).toContain(formatSum(15_000));
    expect(grand?.detail).toContain(formatSum(200_000));
    expect(grand?.detail).toContain(formatSum(345_123));
  });
});
