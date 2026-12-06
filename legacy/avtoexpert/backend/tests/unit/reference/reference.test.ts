import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { normColumnFor } from '../../../src/modules/reference/normColumn';
import { normKind } from '../../../src/modules/reference/normKind';
import {
  defaultMaterials,
  NORM_COLUMNS,
  normsBook,
  normTitleUz,
  tqyTable,
} from '../../../src/modules/reference/referenceData';
import {
  computeTqy,
  type TqyInput,
  type TqyResult,
  tqyApplicable,
} from '../../../src/modules/reference/tqy';
import { mapCollection } from '../../../src/modules/reports/reports.document';

describe('norms book 2013', () => {
  const book = normsBook();
  const byN = (n: number) => book.norms.find((x) => x.n === n);

  it('has every paragraph once, almost all with hours', () => {
    const numbers = book.norms.map((x) => x.n);
    expect(new Set(numbers).size).toBe(numbers.length);
    expect(book.norms.length).toBe(782);
    expect(book.models).toEqual([...NORM_COLUMNS]);
    // A few paragraphs are empty in the book itself (e.g. 416, trunk mat);
    // service coupons (section XXV) carry check marks instead of hours.
    const empty = book.norms
      .filter((x) => !x.section.startsWith('XXV') && Object.keys(x.hours).length === 0)
      .map((x) => x.n);
    expect(empty.length).toBeLessThan(10);
  });

  it('keeps known values and splits part / operation', () => {
    expect(byN(431)).toMatchObject({
      part: 'Передняя панель щитка в сборе',
      operation: 'ремонт №2',
      hours: { nexia_sohc: 2.06, lacetti: 2.4, captiva: 2.8 },
    });
    expect(byN(666)).toMatchObject({ part: 'Крыло переднее', operation: 'ремонт №1' });
    expect(byN(682)?.hours).toMatchObject({ matiz: 2.5, epica: 3.4 });
    // Damas has no bonnet: no norm in its column.
    expect(byN(655)?.hours.damas).toBeUndefined();
  });
});

describe('norm column for a model', () => {
  it.each([
    ['Daewoo Nexia', 'D', 'nexia_sohc', false],
    ['Chevrolet Gentra', 'D', 'lacetti', false],
    ['Chevrolet Matiz', 'A', 'matiz', false],
    ['Chevrolet Damas', 'A', 'damas', false],
    ['Chevrolet Nexia 3', 'D', 'lacetti', true],
    ['Chevrolet Cobalt', 'D', 'lacetti', true],
    ['Chevrolet Malibu', 'E', 'epica', true],
    ['Kia Sportage', 'SUV1', 'captiva', true],
  ] as const)('%s → %s', (model, carClass, column, byAnalog) => {
    expect(normColumnFor(model, carClass)).toMatchObject({ column, byAnalog });
  });

  it('unknown model without a class has no norms', () => {
    expect(normColumnFor('Unknown', null)).toBeNull();
  });
});

describe('norm kind (table of the conclusion)', () => {
  const kindOf = (n: number) => {
    const norm = normsBook().norms.find((x) => x.n === n);
    if (!norm) throw new Error(`no norm ${n}`);
    return normKind(norm);
  };

  it('sorts body norms into removal, repair, geometry, paint and polish', () => {
    expect(kindOf(420)).toBe('removal'); // рычаг стеклоочистителя — снятие и установка
    expect(kindOf(475)).toBe('removal'); // передняя панель — замена
    expect(kindOf(658)).toBe('repair'); // капот — ремонт №4
    expect(kindOf(381)).toBe('geometry'); // устранение перекоса проёма
    expect(kindOf(683)).toBe('paint'); // капот — окраска Б
    expect(kindOf(751)).toBe('polish'); // полировка капота
  });
});

const tqyCases: { name: string; input: TqyInput; expected: Partial<TqyResult> }[] = JSON.parse(
  readFileSync(path.resolve(__dirname, '../../fixtures/tqy-cases.json'), 'utf8'),
);

describe('TQY shared cases (same as the frontend copy)', () => {
  it.each(tqyCases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(computeTqy(c.input)).toMatchObject(c.expected);
  });
});

describe('TQY (УТС)', () => {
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

  it('is not charged only when the car is older than 5 years AND worn over 35%', () => {
    expect(tqyApplicable(6, 40)).toBe(false);
    expect(tqyApplicable(6, 30)).toBe(true);
    expect(tqyApplicable(3, 40)).toBe(true);
  });

  it('sums element, painting and geometry coefficients', () => {
    const r = computeTqy({
      ...base,
      elements: [
        { code: '1', action: 'repair2' },
        { code: '6', action: 'replace' },
      ],
      paintedElements: 3,
      geometry: 'medium',
    });
    // MBS-15, прил. 13: 0.2 (капот №2) + 0.2 (несъёмное крыло) + 0.5 + 0.35 × 2 (окраска)
    // + 1.5 (средний перекос)
    expect(r.totalPct).toBe(3.1);
    expect(r.amount).toBe(3_100_000);
  });

  it('reduces welded replacements by 20% and skips actions without a coefficient', () => {
    const r = computeTqy({
      ...base,
      elements: [
        { code: '8', action: 'replace', welded: true },
        { code: '24', action: 'replace', welded: true },
        { code: '1', action: 'replace' },
      ],
    });
    // (0.5 + 0.5) × 0.8; у капота нет коэффициента замены
    expect(r.totalPct).toBe(0.8);
  });

  it('adds factory assembly disassembly lines and the door opening skew', () => {
    const r = computeTqy({
      ...base,
      disassembly: { full: true, front: true, rear: false },
      geometry: 'opening',
    });
    expect(r.lines.map((l) => l.pct)).toEqual([1, 0.4, 0.5]);
    expect(r.totalPct).toBe(1.9);
  });

  it('is not charged after a prior repair or with corrosion (p. 91)', () => {
    const r = computeTqy({ ...base, excluded: true, paintedElements: 2 });
    expect(r.applicable).toBe(false);
    expect(r.amount).toBe(0);
  });

  it('has no amount without the car value', () => {
    const r = computeTqy({ ...base, carValue: null, paintedElements: 1 });
    expect(r.totalPct).toBe(0.5);
    expect(r.amount).toBeNull();
  });

  it('local / CIS cars: painting counts only up to 3 years', () => {
    const local = { ...base, foreignOrJointVenture: false, paintedElements: 1 };
    expect(computeTqy({ ...local, ageYears: 3 }).totalPct).toBe(0.5);
    expect(computeTqy({ ...local, ageYears: 4 }).totalPct).toBe(0);
  });

  it('table is MBS-15 appendix 13, table 1: 41 body elements and 5 frame items', () => {
    const { elements, source } = tqyTable();
    expect(elements).toHaveLength(46);
    expect(source).toContain('13-илова');
    const byCode = (code: string) => elements.find((e) => e.code === code);
    expect(byCode('1')).toMatchObject({ replace: null, repair2: 0.2, repair34: 0.4 });
    expect(byCode('16')).toMatchObject({ replace: 1, repair2: 0.5, repair34: 0.9 });
    expect(byCode('27.5')).toMatchObject({ replace: null, repair2: 0.5, repair34: 1 });
  });
});

describe('materials', () => {
  it('ships 15 default materials with units', () => {
    const { materials } = defaultMaterials();
    expect(materials).toHaveLength(15);
    expect(materials[0]).toEqual({ name: 'Грунтовка', unit: 'кг', qty: 1, price: 100000 });
  });

  it('prints the quantity with its unit and rounds the sum', () => {
    expect(
      mapCollection('materials', [{ name: 'Грунтовка', qty: 0.6, unit: 'кг', price: 100000 }]),
    ).toEqual([{ idx: 1, name: 'Грунтовка', qty: '0,6 кг', price: '100 000', sum: '60 000' }]);
    expect(mapCollection('materials', [{ name: 'Клей', qty: 2, unit: null, price: 50 }])[0]?.qty).toBe('2');
  });
});

describe('перевод сборника норм на узбекский', () => {
  it('у каждой нормы есть узбекский заголовок без обрывков', () => {
    for (const norm of normsBook().norms) {
      const title = normTitleUz(norm);
      expect(title.trim().length).toBeGreaterThan(0);
      // Узбекские слова, а не русский оригинал (совпасть может только одно
      // слово, одинаковое в обоих языках, например «Механизм»).
      const ru = norm.operation
        ? `${norm.part.replace(/\.$/, '')} — ${norm.operation}`
        : norm.part;
      if (title === ru) expect(ru.trim()).not.toContain(' ');
      expect(title).not.toMatch(/для авт|ля Epica|ва\(сн/);
    }
  });

  it('собирает «деталь — операция» и берёт готовый заголовок для разорванных норм', () => {
    const wash = normsBook().norms.find((n) => n.n === 1);
    expect(wash && normTitleUz(wash)).toBe('Автомобиль — умумий ювиш');
    const roof = normsBook().norms.find((n) => n.n === 756);
    expect(roof && normTitleUz(roof)).toBe('Том — силлиқлаш');
  });
});
