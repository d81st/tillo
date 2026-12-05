import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { tqyTable } from './valuation.data.js';
import { computeTqy, tqyApplicable, type TqyInput, type TqyResult } from './valuation.tqy.js';

/** Общие золотые примеры УТС из AvtoExpert Pro (`tqy-cases.json`) и проверки таблицы приложения 13 MBS-15 */
const tqyCases: Array<{ name: string; input: TqyInput; expected: Partial<TqyResult> }> = JSON.parse(readFileSync(new URL('./fixtures/tqy-cases.json', import.meta.url), 'utf8'));

for (const c of tqyCases) {
  test(`УТС: ${c.name}`, () => {
    const got = computeTqy(tqyTable(), c.input) as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(c.expected)) assert.deepEqual(got[k], v, k);
  });
}

const base: TqyInput = {
  carValue: 100_000_000,
  ageYears: 2,
  wearPct: 15,
  foreignOrJointVenture: true,
  elements: [],
  paintedElements: 0,
  fullPaint: false,
  disassembly: { full: false, front: false, rear: false },
  geometry: null,
  excluded: false,
};
const tqy = (input: TqyInput) => computeTqy(tqyTable(), input);

test('УТС не начисляется, только если машине больше 5 лет И износ больше 35% (п. 91)', () => {
  const t = tqyTable();
  assert.equal(tqyApplicable(t, 6, 40), false);
  assert.equal(tqyApplicable(t, 6, 30), true);
  assert.equal(tqyApplicable(t, 3, 40), true);
});

test('УТС складывает коэффициенты элементов, окраски и перекоса', () => {
  const r = tqy({ ...base, elements: [{ code: '1', action: 'repair2' }, { code: '6', action: 'replace' }], paintedElements: 3, geometry: 'medium' });
  // MBS-15, прил. 13: 0.2 (капот №2) + 0.2 (несъёмное крыло) + 0.5 + 0.35 × 2 (окраска) + 1.5 (средний перекос)
  assert.equal(r.totalPct, 3.1);
  assert.equal(r.amount, 3_100_000);
});

test('замена сваренных элементов −20%; у действия без коэффициента строки нет', () => {
  const r = tqy({ ...base, elements: [{ code: '8', action: 'replace', welded: true }, { code: '24', action: 'replace', welded: true }, { code: '1', action: 'replace' }] });
  // (0.5 + 0.5) × 0.8; у капота нет коэффициента замены
  assert.equal(r.totalPct, 0.8);
});

test('нарушение заводской сборки и перекос проёма', () => {
  const r = tqy({ ...base, disassembly: { full: true, front: true, rear: false }, geometry: 'opening' });
  assert.deepEqual(r.lines.map((l) => l.pct), [1, 0.4, 0.5]);
  assert.equal(r.totalPct, 1.9);
});

test('после прежнего ремонта или с коррозией УТС нет (п. 91)', () => {
  const r = tqy({ ...base, excluded: true, paintedElements: 2 });
  assert.equal(r.applicable, false);
  assert.equal(r.amount, 0);
});

test('без стоимости автомобиля суммы нет', () => {
  const r = tqy({ ...base, carValue: null, paintedElements: 1 });
  assert.equal(r.totalPct, 0.5);
  assert.equal(r.amount, null);
});

test('местные и СНГ: окраска учитывается только до 3 лет', () => {
  const local = { ...base, foreignOrJointVenture: false, paintedElements: 1 };
  assert.equal(tqy({ ...local, ageYears: 3 }).totalPct, 0.5);
  assert.equal(tqy({ ...local, ageYears: 4 }).totalPct, 0);
});

test('таблица — приложение 13 MBS-15, табл. 1: 41 элемент кузова и 5 лонжеронов', () => {
  const { elements, source } = tqyTable();
  assert.equal(elements.length, 46);
  assert.ok(source.includes('13-илова'));
  const byCode = (code: string) => elements.find((e) => e.code === code);
  assert.deepEqual([byCode('1')?.replace, byCode('1')?.repair2, byCode('1')?.repair34], [null, 0.2, 0.4]);
  assert.deepEqual([byCode('16')?.replace, byCode('16')?.repair2, byCode('16')?.repair34], [1, 0.5, 0.9]);
  assert.deepEqual([byCode('27.5')?.replace, byCode('27.5')?.repair2, byCode('27.5')?.repair34], [null, 0.5, 1]);
});
