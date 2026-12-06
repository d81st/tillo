/**
 * Утрата товарной стоимости (УТС, ТҚЙ / TQY) по MBS-15, методика п. 88–100,
 * с коэффициентами из приложения 13, таблица 1 (`/api/reference/tqy`).
 * Копия `backend/src/modules/reference/tqy.ts` для живого расчёта на шаге 4:
 * править обе вместе, общие примеры в `backend/tests/fixtures/tqy-cases.json`.
 *
 * СУТС = СКТС × ΣКУТСi / 100%.
 */

export interface TqyElement {
  code: string;
  zone: string;
  name: string;
  replace: number | null;
  repair2: number | null;
  repair34: number | null;
}

export interface TqyTable {
  source: string;
  elements: TqyElement[];
  painting: { fullOrExterior: number; firstElement: number; eachNextElement: number };
  disassembly: { full: number; front: number; rear: number };
  geometry: Record<GeometryLevel, number>;
  weldedReplacementReductionPct: number;
  conditions: {
    maxAgeYears: number;
    maxWearPct: number;
    paintingMaxAgeYearsLocalCis: number;
    paintingMaxAgeYearsForeign: number;
  };
}

export const TQY_ACTIONS = ['replace', 'repair2', 'repair34'] as const;
export type TqyAction = (typeof TQY_ACTIONS)[number];
export const GEOMETRY_LEVELS = ['opening', 'simple', 'medium', 'complex', 'veryComplex'] as const;
export type GeometryLevel = (typeof GEOMETRY_LEVELS)[number];

/** Что эксперт отметил для УТС (хранится в `reports.tqy`). */
export interface TqyData {
  /** Прежний ремонт, окраска или коррозия кузова (п. 91): УТС не начисляется. */
  excluded: boolean;
  elements: { code: string; action: TqyAction; welded?: boolean }[];
  /** Число окрашиваемых наружных элементов; `null` — по строкам окраски шага 4. */
  paintedElements: number | null;
  /** Полная или наружная окраска кузова. */
  fullPaint: boolean;
  /** Нарушение заводской сборки (п. 30, 30.1, 30.2 прил. 13). */
  disassembly: { full: boolean; front: boolean; rear: boolean };
  geometry: GeometryLevel | null;
}

export const EMPTY_TQY: TqyData = {
  excluded: false,
  elements: [],
  paintedElements: null,
  fullPaint: false,
  disassembly: { full: false, front: false, rear: false },
  geometry: null,
};

export interface TqyInput extends Omit<TqyData, 'paintedElements'> {
  /** Стоимость автомобиля на момент повреждения (рыночная), сум; `null` — не определена. */
  carValue: number | null;
  ageYears: number;
  /** Эксплуатационный износ автомобиля, %. */
  wearPct: number | null;
  /**
   * Иностранного производства (в том числе по лицензии или в совместном
   * предприятии, п. 97) — окраска учитывается до 5 лет, иначе до 3 лет.
   */
  foreignOrJointVenture: boolean;
  paintedElements: number;
}

export interface TqyLine {
  label: string;
  pct: number;
}

export interface TqyResult {
  applicable: boolean;
  reason: string | null;
  lines: TqyLine[];
  totalPct: number;
  /** Сумма УТС, сум; `null`, если неизвестна стоимость автомобиля. */
  amount: number | null;
}

const ACTION_LABEL: Record<TqyAction, string> = {
  replace: 'алмаштириш',
  repair2: '№2 таъмир',
  repair34: '№3–4 таъмир',
};

export const GEOMETRY_LABEL: Record<GeometryLevel, string> = {
  opening: 'Эшик ўрнининг (проём) қийшайиши',
  simple: 'Оддий (мураккаб бўлмаган) қийшайиш',
  medium: 'Ўртача қийшайиш',
  complex: 'Мураккаб қийшайиш',
  veryComplex: 'Ўта мураккаб қийшайиш',
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Не начисляется, только если износ больше 35% и машине больше 5 лет
 * одновременно (п. 91: «TQY faqat ikkala shart bajarilganda hisoblanmaydi»).
 */
export function tqyApplicable(table: TqyTable, ageYears: number, wearPct: number | null): boolean {
  const { maxAgeYears, maxWearPct } = table.conditions;
  return !(ageYears > maxAgeYears && (wearPct ?? 0) > maxWearPct);
}

/** Окраска учитывается в УТС для машин не старше 3 (местные/СНГ) или 5 лет (п. 97). */
export function paintingCounts(
  table: TqyTable,
  ageYears: number,
  foreignOrJointVenture: boolean,
): boolean {
  const c = table.conditions;
  return (
    ageYears <=
    (foreignOrJointVenture ? c.paintingMaxAgeYearsForeign : c.paintingMaxAgeYearsLocalCis)
  );
}

export function computeTqy(table: TqyTable, input: TqyInput): TqyResult {
  const empty = (reason: string): TqyResult => ({
    applicable: false,
    reason,
    lines: [],
    totalPct: 0,
    amount: 0,
  });
  if (!tqyApplicable(table, input.ageYears, input.wearPct)) {
    return empty('машинага 5 йилдан ортиқ ва эскириши 35% дан ортиқ (91-банд)');
  }
  if (input.excluded) {
    return empty(
      'транспорт воситаси илгари таъмирланган (бўялган) ёки кузовида коррозия бор (91-банд)',
    );
  }

  const lines: TqyLine[] = [];
  const welded: TqyLine[] = [];
  for (const { code, action, welded: isWelded } of input.elements) {
    const el = table.elements.find((e) => e.code === code);
    const pct = el?.[action];
    if (!el || pct === null || pct === undefined) continue;
    const line = { label: `${el.name} — ${ACTION_LABEL[action]}`, pct };
    if (action === 'replace' && isWelded) welded.push(line);
    else lines.push(line);
  }
  // п. 95: замена сваренных между собой несъёмных элементов — сумма группы −20%.
  if (welded.length > 1) {
    const k = 1 - table.weldedReplacementReductionPct / 100;
    for (const w of welded)
      lines.push({
        label: `${w.label} (−20%, 95-банд)`,
        pct: round2(w.pct * k),
      });
  } else {
    lines.push(...welded);
  }

  if (paintingCounts(table, input.ageYears, input.foreignOrJointVenture)) {
    if (input.fullPaint) {
      lines.push({
        label: 'Кузовни тўлиқ ёки ташқи бўяш',
        pct: table.painting.fullOrExterior,
      });
    } else if (input.paintedElements > 0) {
      const n = input.paintedElements;
      lines.push({
        label: `Кузовнинг ${n} та ташқи элементини бўяш (98-банд)`,
        pct: round2(table.painting.firstElement + table.painting.eachNextElement * (n - 1)),
      });
    }
  }
  const d = input.disassembly;
  if (d.full) {
    lines.push({
      label: 'Салонни тўлиқ қисмларга ажратишда заводда йиғилганлик яхлитлигининг бузилиши',
      pct: table.disassembly.full,
    });
  }
  if (d.front) {
    lines.push({
      label: 'Олд қисмни тўлиқ ажратишда заводда йиғилганлик яхлитлигининг бузилиши',
      pct: table.disassembly.front,
    });
  }
  if (d.rear) {
    lines.push({
      label: 'Орқа қисмни тўлиқ ажратишда заводда йиғилганлик яхлитлигининг бузилиши',
      pct: table.disassembly.rear,
    });
  }
  if (input.geometry) {
    lines.push({
      label: GEOMETRY_LABEL[input.geometry],
      pct: table.geometry[input.geometry],
    });
  }

  const totalPct = round2(lines.reduce((s, l) => s + l.pct, 0));
  return {
    applicable: true,
    reason: null,
    lines,
    totalPct,
    amount: input.carValue === null ? null : Math.round((input.carValue * totalPct) / 100),
  };
}
