import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { mapReportToStep4, toApiStep4 } from '@/features/reports/lib/reportMapper';
import { computeTqy, type TqyInput, type TqyResult, type TqyTable } from '@/features/reports/lib/tqy';

const backend = (file: string) =>
  readFileSync(path.resolve(import.meta.dirname, '../../../../backend', file), 'utf8');

const table: TqyTable = JSON.parse(backend('data/tqy-coefficients.json'));
const cases: { name: string; input: TqyInput; expected: Partial<TqyResult> }[] = JSON.parse(
  backend('tests/fixtures/tqy-cases.json'),
);

/**
 * Формулы УТС совпадают. Таблица коэффициентов на сервере читается из
 * справочника (`tqyTable()`), на сайте приходит аргументом. Это различие
 * убирается перед сравнением. Скобки остаются: они меняют порядок действий.
 */
function tqyFormula(src: string): string {
  const start = src.indexOf('const ACTION_LABEL');
  return src
    .slice(start)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    .replace(/const table = tqyTable\(\);\s*/g, '')
    .replace(/tqyTable\(\)/g, 'table')
    .replace(/\s+/g, '')
    .replace(/,(?=[\])\}])/g, '')
    .replace(/table:TqyTable,/g, '')
    .replace(/tqyApplicable\(table,/g, 'tqyApplicable(')
    .replace(/paintingCounts\(table,/g, 'paintingCounts(');
}

describe('frontend TQY copy matches the backend cases', () => {
  it.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(computeTqy(table, c.input)).toMatchObject(c.expected);
  });

  it('the calculation matches the server, including parentheses', () => {
    const front = readFileSync(
      path.resolve(import.meta.dirname, '../../../src/features/reports/lib/tqy.ts'),
      'utf8',
    );
    expect(tqyFormula(front)).toBe(tqyFormula(backend('src/modules/reference/tqy.ts')));
  });

  it('labels and reasons are the same text as on the server', () => {
    const src = backend('src/modules/reference/tqy.ts');
    for (const text of ['№3–4 таъмир', 'Ўта мураккаб қийшайиш', '(91-банд)', '95-банд)']) {
      expect(src).toContain(text);
    }
  });
});

describe('TQY in the step 4 payload', () => {
  it('round-trips through the mapper with defaults for missing fields', () => {
    const step4 = mapReportToStep4({
      hourlyRate: 42000,
      tqy: { elements: [{ code: '1', action: 'repair2' }], fullPaint: true },
    });
    expect(step4?.tqy).toEqual({
      excluded: false,
      elements: [{ code: '1', action: 'repair2' }],
      paintedElements: null,
      fullPaint: true,
      disassembly: { full: false, front: false, rear: false },
      geometry: null,
    });
    expect(step4 && toApiStep4(step4).tqy).toEqual(step4?.tqy);
    expect(mapReportToStep4({ hourlyRate: 42000 })?.tqy).toBeNull();
  });
});
