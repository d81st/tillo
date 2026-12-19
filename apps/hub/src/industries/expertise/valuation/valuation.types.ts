/** Типы справочников оценки: таблица УТС, сборник норм времени, материалы, части автомобиля. Только описания — без кода и данных. */

export const NORM_COLUMNS = ['nexia_sohc', 'damas', 'tico', 'matiz', 'matiz_best', 'spark', 'nexia_dohc', 'lacetti', 'captiva', 'tacuma', 'epica'] as const;
export type NormColumn = (typeof NORM_COLUMNS)[number];

export const NORM_COLUMN_LABELS: Record<NormColumn, string> = {
  nexia_sohc: 'Нексия SOHC',
  damas: 'Дамас',
  tico: 'Тико',
  matiz: 'Матиз',
  matiz_best: 'Матиз Best',
  spark: 'Спарк',
  nexia_dohc: 'Нексия DOHC',
  lacetti: 'Ласетти',
  captiva: 'Каптива',
  tacuma: 'Такума',
  epica: 'Эпика',
};

export interface Norm {
  /** Номер параграфа в сборнике. */
  n: number;
  section: string;
  group: string;
  part: string;
  operation: string;
  name: string;
  /** Нормо-часы по моделям; модели без нормы отсутствуют. */
  hours: Partial<Record<NormColumn, number>>;
}

export interface NormsBook {
  source: string;
  models: NormColumn[];
  markup: { over5to8Years: number; over8Years: number; notFor: string[] };
  norms: Norm[];
}

export interface TqyElement {
  code: string;
  zone: 'front' | 'middle' | 'rear';
  name: string;
  /** Коэффициент УТС, %; `null` — для этого вида работ не начисляется. */
  replace: number | null;
  repair2: number | null;
  repair34: number | null;
}

export interface TqyTable {
  source: string;
  formula: string;
  elements: TqyElement[];
  painting: { fullOrExterior: number; firstElement: number; eachNextElement: number };
  disassembly: { full: number; front: number; rear: number };
  geometry: Record<'opening' | 'simple' | 'medium' | 'complex' | 'veryComplex', number>;
  weldedReplacementReductionPct: number;
  conditions: { maxAgeYears: number; maxWearPct: number; paintingMaxAgeYearsLocalCis: number; paintingMaxAgeYearsForeign: number };
}

export interface DefaultMaterial {
  name: string;
  unit: string;
  qty: number;
  price: number;
}

/** Часть автомобиля или вид повреждения: узбекский текст для документа и русская подсказка. */
export interface VehicleTerm {
  uz: string;
  ru: string;
  zone?: string;
}

export interface NormsUz {
  parts: Record<string, string>;
  operations: Record<string, string>;
  titles: Record<string, string>;
}
