import { describe, expect, it } from 'vitest';
import {
  step4PatchSchema,
  step4Schema,
} from '../../../src/modules/reports/reports.schema';
import { workAmount } from '../../../src/modules/reports/reports.works';

describe('step 4 schemas (works by norms)', () => {
  it('accepts a work from the norms book with defaults for kind, qty and price', () => {
    const data = step4Schema.parse({
      hourly_rate: 42000,
      norm_column: 'lacetti',
      repair_works: [{ part_name: 'Капот — ремонт №2', hours: 1.6, norm_n: 655 }],
      paint_works: [{ part_name: 'Капот', paint_hours: 3.4 }],
    });
    expect(data.repair_works[0]).toMatchObject({ kind: 'repair', qty: 1, price: 0, norm_n: 655 });
    expect(data.paint_works[0]).toMatchObject({ paint_price: 0, polish_price: 0 });
    expect(data.spare_parts).toEqual([]);
  });

  it('rejects an unknown norms column and an unknown work kind', () => {
    expect(step4Schema.safeParse({ hourly_rate: 1000, norm_column: 'cobalt' }).success).toBe(false);
    expect(
      step4Schema.safeParse({
        hourly_rate: 1000,
        repair_works: [{ part_name: 'x', kind: 'paint' }],
      }).success,
    ).toBe(false);
  });

  it('rejects an hourly rate below 1000 sums, and a workshop rate that is neither empty nor that', () => {
    expect(step4Schema.safeParse({ hourly_rate: 999 }).success).toBe(false);
    expect(step4Schema.safeParse({ hourly_rate: 1000 }).success).toBe(true);
    expect(
      step4Schema.safeParse({
        hourly_rate: 1000,
        hourly_sources: [{ name: 'СТО', rate: 0 }],
      }).success,
    ).toBe(true);
    expect(
      step4Schema.safeParse({
        hourly_rate: 1000,
        hourly_sources: [{ name: 'СТО', rate: 500 }],
      }).success,
    ).toBe(false);
  });

  it('autosave patch keeps absent lists absent (does not wipe saved rows)', () => {
    const patch = step4PatchSchema.parse({ hourly_rate: 50000 });
    expect(patch).toEqual({ hourly_rate: 50000 });
  });
});

describe('workAmount', () => {
  it('is hours × qty × hourly rate rounded to whole sums', () => {
    expect(workAmount(2.35, 1, 42000)).toBe(98700);
    expect(workAmount(0.5, 2, 10001)).toBe(10001);
    expect(workAmount(1.25, null, 1001)).toBe(1251);
    expect(workAmount(3, 1, null)).toBe(0);
    // Пустые часы не дают NaN: в форме поле ещё не заполнено, сумма строки 0.
    expect(workAmount(undefined as unknown as number, 1, 42000)).toBe(0);
  });
});
