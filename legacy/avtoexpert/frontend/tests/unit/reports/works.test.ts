import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { mapReportToStep4, toApiStep4 } from '@/features/reports/lib/reportMapper';
import { NORM_COLUMN_LABELS, NORM_COLUMNS, workAmount } from '@/features/reports/lib/works';
import { MAX_HOURLY_RATE, MIN_HOURLY_RATE, step4Schema } from '@/features/reports/schema/step4.schema';

const backend = (file: string) =>
  readFileSync(path.resolve(__dirname, '../../../../backend/src', file), 'utf8');

describe('works by norms', () => {
  it('norms columns and labels match the backend reference', () => {
    const src = backend('modules/reference/referenceData.ts');
    for (const column of NORM_COLUMNS) {
      expect(src).toContain(`${column}: '${NORM_COLUMN_LABELS[column]}'`);
    }
  });

  it('нормо-час имеет те же границы, что сервер', () => {
    const src = backend('modules/reports/reports.schema.ts');
    const literal = (n: number) => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '_');
    expect(src).toContain(`export const MIN_HOURLY_RATE = ${literal(MIN_HOURLY_RATE)};`);
    expect(src).toContain(`export const MAX_HOURLY_RATE = ${literal(MAX_HOURLY_RATE)};`);
  });

  it('row sum is hours × qty × hourly rate, as on the server', () => {
    // Скобки остаются: они меняют порядок действий. Комментарии и пробелы — нет.
    const formula = (src: string) => {
      const start = src.indexOf('export function workAmount');
      const end = src.indexOf('\n}', start);
      return src
        .slice(start, end + 2)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')
        .replace(/\s+/g, '')
        .replace(/,(?=[\])\}])/g, '');
    };
    const front = readFileSync(
      path.resolve(__dirname, '../../../src/features/reports/lib/works.ts'),
      'utf8',
    );
    expect(formula(front)).toBe(formula(backend('modules/reports/reports.works.ts')));
    expect(workAmount(2.35, 1, 42000)).toBe(98700);
    expect(workAmount(0.5, 2, 10001)).toBe(10001);
    expect(workAmount(1.25, null, 1001)).toBe(1251);
    expect(workAmount(3, 1, null)).toBe(0);
    expect(workAmount(undefined as unknown as number, 1, 42000)).toBe(0);
  });

  it('opens a legacy report: hours from the saved sum, kind repair', () => {
    const step4 = mapReportToStep4({
      hourlyRate: 40000,
      repair_works: [{ partName: 'Капот', partType: "Bo'luvchi", price: 50000, hours: null }],
      paint_works: [{ partName: 'Капот', paintPrice: 80000, polishPrice: 0 }],
    });
    expect(step4?.repair_works).toEqual([
      { part_name: 'Капот', kind: 'repair', hours: 1.25, qty: 1, norm_n: null },
    ]);
    expect(step4?.paint_works).toEqual([{ part_name: 'Капот', paint_hours: 2, polish_hours: 0 }]);
    expect(step4?.norm_column).toBeNull();
  });

  it('sends hours, kind, norms column and computed sums', () => {
    const payload = toApiStep4({
      hourly_rate: 42000,
      norm_column: 'lacetti',
      repair_works: [{ part_name: 'Проём', kind: 'geometry', hours: 2.5, qty: 2, norm_n: 381 }],
      paint_works: [{ part_name: 'Капот', paint_hours: 3.4, polish_hours: 0 }],
      spare_parts: [],
      materials: [],
    });
    expect(payload).toMatchObject({
      norm_column: 'lacetti',
      repair_works: [
        { part_name: 'Проём', kind: 'geometry', hours: 2.5, qty: 2, norm_n: 381, price: 210000 },
      ],
      paint_works: [
        { part_name: 'Капот', paint_hours: 3.4, polish_hours: null, paint_price: 142800, polish_price: 0 },
      ],
    });
  });

  it('form: a work needs a name and hours; a paint row needs paint or polish hours', () => {
    const base = {
      hourly_rate: 42000,
      damages: [{ part: 'Капот', damage: 'эзилган (ботиқ)' }],
      spare_parts: [],
      materials: [],
      paint_works: [],
    };
    const work = { part_name: 'Капот — ремонт №2', kind: 'repair' as const, hours: 1.6, qty: 1 };
    expect(step4Schema.safeParse({ ...base, repair_works: [work] }).success).toBe(true);
    expect(step4Schema.safeParse({ ...base, repair_works: [] }).success).toBe(false);
    // Акт осмотра: без повреждений шаг не заполнен.
    expect(step4Schema.safeParse({ ...base, damages: [], repair_works: [work] }).success).toBe(
      false,
    );
    expect(
      step4Schema.safeParse({ ...base, repair_works: [{ ...work, hours: 0 }] }).success,
    ).toBe(false);
    expect(
      step4Schema.safeParse({
        ...base,
        repair_works: [work],
        paint_works: [{ part_name: 'Капот', paint_hours: 0, polish_hours: 0 }],
      }).success,
    ).toBe(false);
  });
});
