import PizZip from 'pizzip';
import { describe, expect, it } from 'vitest';
import {
  DocGenerator,
  mapCollection,
  mapWorks,
  paintScope,
  type ReportData,
} from '../../../src/modules/reports/reports.document';
import { numberToWordsUz } from '../../../src/modules/reports/reports.format';
import { computeReportTotals } from '../../../src/modules/reports/reports.totals';

/**
 * Renders the real template with 0, 1 and N rows per repeating group and
 * checks the table structure of the output: row counts follow the data,
 * merged total rows keep their gridSpan, and no template tag is left behind.
 */

function reportData(n: number, overrides: Record<string, unknown> = {}): ReportData {
  const rows = (make: (i: number) => Record<string, unknown>) =>
    Array.from({ length: n }, (_, i) => make(i + 1));
  const base = {
    expertName: 'Тагаев Ж.К.',
    reportNumber: '11-2/05/07',
    reportDate: new Date('2026-05-11T00:00:00'),
    applicationDate: new Date('2026-05-08T00:00:00'),
    carModel: 'NEXIA',
    carYear: 2019,
    carColor: 'жигарранг',
    bodyType: 'СЕДАН',
    licensePlate: '70/D043KB',
    ownerName: 'Қурбанов Асад',
    techPassport: 'AAF 1234567',
    techPassportPlace: 'Қашқадарё вилояти',
    mileage: 126000,
    odometerStatus: 'Неисправен',
    vinCode: 'XWB5V31BVKA502371',
    engineNumber: 'B15D2',
    transmissionType: 'МТ',
    cameraModel: 'SAMSUNG',
    productionStatus: 'В производстве',
    analog1Mileage: 100000,
    analog1Price: 90000000,
    analog2Mileage: 120000,
    analog2Price: 85000000,
    analog3Mileage: 140000,
    analog3Price: 80000000,
    factoryPrice: 120000000,
    bargainPct: 95,
    carClass: 'D',
    wearCondition: null,
    hourlyRate: 42000,
    repairWorks: [
      ...rows((i) => ({ partName: `Ечиш ${i}`, kind: 'removal', hours: 0.5, qty: 2, price: 42000 })),
      ...rows((i) => ({ partName: `Деталь ${i}`, kind: 'repair', hours: 1.5, qty: 1, price: 63000 })),
    ],
    paintWorks: rows((i) => ({
      partName: `Элемент ${i}`,
      paintHours: 2,
      polishHours: 0.5,
      paintPrice: 84000,
      polishPrice: 21000,
    })),
    spareParts: rows((i) => ({ name: `Запчасть ${i}`, qty: 2, price: 300 })),
    materials: rows((i) => ({ name: `Материал ${i}`, qty: 1, price: 50 })),
    ...overrides,
  };
  const totals = computeReportTotals(base, {
    repairWorksList: base.repairWorks as { price: number }[],
    paintWorksList: base.paintWorks as { paintPrice: number; polishPrice: number }[],
    sparePartsList: base.spareParts as { price: number; qty: number }[],
    materialsList: base.materials as { price: number; qty: number }[],
  });
  return { ...base, totals } as ReportData;
}

async function renderXml(n: number, overrides: Record<string, unknown> = {}): Promise<string> {
  const buffer = await new DocGenerator().generateDocument(reportData(n, overrides));
  return new PizZip(buffer).file('word/document.xml')?.asText() ?? '';
}

const text = (xml: string) => xml.replace(/<[^>]+>/g, '');
const tables = (xml: string) => xml.match(/<w:tbl>.*?<\/w:tbl>/gs) ?? [];
const rowCount = (tbl: string) => (tbl.match(/<w:tr[ >]/g) ?? []).length;
const tableWith = (xml: string, marker: string) =>
  tables(xml).find((t) => text(t).includes(marker)) ?? '';

describe('DocGenerator with the production template', () => {
  it.each([0, 1, 15])('renders %i rows per repeating group', async (n) => {
    const xml = await renderXml(n);
    const plain = text(xml);

    expect(plain).not.toMatch(/\{[#/%^]?[a-z_0-9]+\}/);
    expect(plain).toContain('11-2/05/07');
    expect(plain).toContain('2026 йил 11-май');
    expect(plain).toContain(numberToWordsUz(reportData(n).totals.grandTotal));

    // table 1 «Ечиб – ўрнатиш»: header + n removal rows
    const removal = tableWith(xml, '№НомиН/с');
    expect(rowCount(removal)).toBe(n + 1);
    // repairs: one loop row → n rows «№ | Номи | Н/с | Сони | Нархи | Сўммаси»
    if (n > 0) {
      expect(text(removal)).toContain(`Ечиш ${n}0,5221 00042 000`);
      const repair = tableWith(xml, 'Деталь 1');
      expect(rowCount(repair)).toBe(n);
      expect(text(repair)).toContain(`Деталь ${n}1,5163 00063 000`);
    }
    // painting: one row for painting, one for polishing, then subtotal,
    // markup (7-year-old car) and total rows with gridSpan=5
    const paint = tableWith(xml, 'Жами устама ва ҚҚС билан');
    expect(rowCount(paint)).toBe((n > 0 ? 2 : 0) + 3);
    if (n > 0) {
      expect(text(paint)).toContain(`бўёқлаш: Элемент 1`);
      expect(text(paint)).toContain(`${2 * n}1${(84000 * n).toLocaleString('ru-RU').replace(/\s/g, ' ')}`);
    }
    expect(text(paint)).toContain('Устама 10%');
    expect(paint).toContain('<w:gridSpan w:val="5"/>');
    // materials: header + n rows + total (gridSpan=4)
    const materials = tableWith(xml, n > 0 ? 'Материал 1' : '182');
    if (n > 0) {
      expect(rowCount(materials)).toBe(n + 2);
      expect(materials).toContain('<w:gridSpan w:val="4"/>');
    }
  });

  it('prints the inspection table right after the damage phrase', async () => {
    const xml = await renderXml(1, {
      damages: [
        { part: 'Олд бампер', damage: 'деформацияланган', note: 'чап томони' },
        { part: 'Капот', damage: 'эзилган (ботиқ)' },
      ],
    });
    const table = tableWith(xml, 'Шикастланган қисм');
    expect(rowCount(table)).toBe(3);
    expect(text(table)).toContain('1Олд бампердеформацияланган (чап томони)');
    expect(text(table)).toContain('2Капотэзилган (ботиқ)');
    const plain = text(xml);
    expect(plain.indexOf('шкастланганлиги аниқланди:')).toBeLessThan(
      plain.indexOf('Шикастланган қисм'),
    );
  });

  it('prints the gearbox in Uzbek as in the expert samples', async () => {
    expect(text(await renderXml(1, { transmissionType: 'АКПП' }))).toContain('АУЎҚ/УЎҚ');
    expect(text(await renderXml(1, { transmissionType: 'МКПП' }))).toContain('МУЎҚ/УЎҚ');
  });

  it('shows the mileage-by-method paragraph only for a faulty odometer', async () => {
    const faulty = text(await renderXml(1));
    expect(faulty).toContain('9-иловасига асосан');
    expect(faulty).toMatch(/Спидометр\s+қўрсаткичи\s*-/);

    const ok = text(await renderXml(1, { odometerStatus: 'Исправен' }));
    expect(ok).not.toContain('9-иловасига асосан');
    expect(ok).toContain('126 000 км');
  });

  it('in production: analogs, bargaining coefficient and price-based wear', async () => {
    const plain = text(await renderXml(1));
    expect(plain).toContain('Савдолашиш коэффициенти95%');
    expect(plain).toContain('Бозор қиймати (Бсот)80 750 000 сўм');
    expect(plain).toContain('И = (Ц нов. – Ц оц.)');
    expect(plain).not.toContain('Ифиз = (Иб + Ик)');
  });

  it('discontinued: analog rows hidden, combined wear with the 90% cap', async () => {
    const plain = text(
      await renderXml(1, {
        productionStatus: 'Снят с производства',
        productionStopYear: 2010,
        carYear: 2008,
        analog1Price: 0,
        analog2Price: 0,
        analog3Price: 0,
      }),
    );
    expect(plain).not.toContain('Аналог №1');
    expect(plain).not.toContain('Савдолашиш коэффициенти');
    expect(plain).toContain('Ифиз = (Иб + Ик) × А = (99 + 0) × 1,050 = 90%');
    expect(plain).toContain('Иф – функционал (маънавий) емирилиш (65-банд) – 20%');
    expect(plain).toContain('емирилиши 50% деб қабул қилинди (15-сон МБС');
    expect(plain).toContain('Устама 20%');
  });
});

describe('MBS-15 audit: vehicle details, sources, text fixes', () => {
  it('prints optional vehicle rows only when filled', async () => {
    const empty = text(await renderXml(1));
    expect(empty).not.toContain('Ишлаб чиқарувчи');
    expect(empty).not.toContain('Бўёқ тури');

    const plain = text(
      await renderXml(1, {
        details: {
          manufacturer: 'UzAuto Motors',
          modification: '1.5 AT',
          equipment: 'LTZ',
          seats: 5,
          doors: 4,
          engineVolume: 1485,
          enginePower: 106,
          engineCylinders: 4,
          paintType: 'металлик',
        },
      }),
    );
    expect(plain).toContain('Ишлаб чиқарувчиUzAuto Motors');
    expect(plain).toContain('Модификацияси, комплектацияси1.5 AT, LTZ');
    expect(plain).toContain('Двигательҳажми 1 485 см³, қуввати 106 о.к., 4 цилиндр');
    expect(plain).toContain('Бўёқ турим');
    expect(plain).toContain('ўриндиқлар – 5, эшиклар – 4');
  });

  it('analog sources and workshops in the literature; default workshop', async () => {
    const plain = text(
      await renderXml(1, {
        analogSources: ['olx.uz/12345', '', ''],
        hourlySources: [
          { name: 'Samavtotexxizmat', rate: 42000 },
          { name: 'Avto Servis Plus', rate: null },
        ],
      }),
    );
    expect(plain).toContain('сўм; манба: olx.uz/12345');
    expect(plain).toContain('“Samavtotexxizmat” техник хизмат кўрсатиш станциясида 1 соатига тўланадиган иш ҳақи тўғрисидаги маълумот (42 000 сўм);');
    expect(plain).toContain('“Avto Servis Plus” техник хизмат');
    const dflt = text(await renderXml(1));
    expect(dflt).toContain('“Samavtotexxizmat” техник хизмат');
  });

  it('space before «сон» and a hyphen before the case suffix', async () => {
    const plain = text(await renderXml(1));
    expect(plain).toContain('Ишлаб чиқариш ҳолатиишлаб чиқарилмоқда');
    expect(plain).toContain('11-2/05/07 сон');
    expect(plain).toContain('Тагаев Ж.К.-га топширилган');
  });
});

describe('TQY section (MBS-15 p. 88–100)', () => {
  const tqy = (extra: Record<string, unknown> = {}) => ({
    excluded: false,
    elements: [{ code: '1', action: 'repair34' }],
    paintedElements: null,
    fullPaint: false,
    disassembly: { full: false, front: false, rear: false },
    geometry: null,
    ...extra,
  });

  it('prints the coefficients table and adds TQY to the synthesis', async () => {
    // 7 years, wear 32.71% ≤ 35% → charged; painting does not count after 5 years
    const data = reportData(1, { tqy: tqy() });
    expect(data.totals.tqyAmount).toBe(323_000); // 80 750 000 × 0,4%
    const plain = text(await renderXml(1, { tqy: tqy() }));
    expect(plain).toContain('Капот — №3–4 таъмир');
    expect(plain).toContain('СУТС = СКТС × ΣКУТС / 100% = 80 750 000 × 0,4 / 100 = 323 000 сўм');
    expect(plain).toMatch(/\+ 323 000 = /);
    expect(plain).not.toContain('ҳисобланмайди: ');
  });

  it('no section without TQY input, a reason when it is not charged', async () => {
    const none = text(await renderXml(1));
    expect(none).not.toContain('СУТС = СКТС');
    const excluded = text(await renderXml(1, { tqy: tqy({ excluded: true }) }));
    expect(excluded).not.toContain('СУТС = СКТС');
    expect(excluded).toContain('товар қийматининг йўқотилиши ҳисобланмайди: транспорт воситаси илгари');
  });
});

describe('mapCollection', () => {
  it('renames columns, numbers rows, computes sums and formats money', () => {
    expect(mapCollection('spare_parts', [{ name: 'Фара', qty: 2, price: 150000 }])).toEqual([
      { idx: 1, name: 'Фара', qty: 2, price: '150 000', sum: '300 000' },
    ]);
    expect(mapCollection('materials', [{ name: null, qty: 0.6, unit: 'кг', price: null }])).toEqual([
      { idx: 1, name: '', qty: '0,6 кг', price: '0', sum: '0' },
    ]);
  });
});

describe('mapWorks', () => {
  const works = [
    { partName: 'Бампер', kind: 'removal', hours: 1.2, qty: 1, price: 50400 },
    { partName: 'Капот', kind: 'repair', hours: 2.35, qty: 1, price: 98700 },
    { partName: 'Проём', kind: 'geometry', hours: 2.5, qty: 2, price: 210000 },
    { partName: 'Крыло', kind: null, hours: null, qty: null, price: 30000 },
  ];

  it('splits rows by table and shows hours, unit price and sum', () => {
    expect(mapWorks('removal_works', works, 42000)).toEqual([
      { idx: 1, part_name: 'Бампер', hours: '1,2', qty: '1', price: '50 400', sum: '50 400' },
    ]);
    expect(mapWorks('repair_works', works, 42000)).toEqual([
      { idx: 1, part_name: 'Капот', hours: '2,35', qty: '1', price: '98 700', sum: '98 700' },
      { idx: 2, part_name: 'Проём', hours: '2,5', qty: '2', price: '105 000', sum: '210 000' },
      // legacy row without hours: price = stored sum, hours column empty
      { idx: 3, part_name: 'Крыло', hours: '', qty: '1', price: '30 000', sum: '30 000' },
    ]);
  });
});

describe('paintScope', () => {
  it('sums hours and amounts of painting and polishing', () => {
    const scope = paintScope(
      [
        { partName: 'Капот', paintHours: 3.4, polishHours: 1.5, paintPrice: 142800, polishPrice: 63000 },
        { partName: 'Крыло', paintHours: 2, polishHours: null, paintPrice: 84000, polishPrice: 0 },
      ],
      42000,
    );
    expect(scope).toEqual({
      has_paint: true,
      paint_parts: 'Капот, Крыло',
      paint_hours: '5,4',
      paint_sum: '226 800',
      has_polish: true,
      polish_idx: 2,
      polish_parts: 'Капот',
      polish_hours: '1,5',
      polish_sum: '63 000',
    });
    expect(paintScope([], 42000)).toMatchObject({ has_paint: false, has_polish: false });
  });
});
