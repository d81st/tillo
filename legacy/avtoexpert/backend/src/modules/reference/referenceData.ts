/**
 * Справочные данные из `backend/data` (в репозитории, только чтение):
 * нормы времени «Узавтотеххизмат» 2013, коэффициенты УТС, материалы.
 * Файлы читаются один раз при первом обращении.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** `backend/data`, одинаково из `src/modules/reference` и `dist/modules/reference`. */
const DATA_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../data',
);

export const NORM_COLUMNS = [
  'nexia_sohc',
  'damas',
  'tico',
  'matiz',
  'matiz_best',
  'spark',
  'nexia_dohc',
  'lacetti',
  'captiva',
  'tacuma',
  'epica',
] as const;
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
  painting: {
    fullOrExterior: number;
    firstElement: number;
    eachNextElement: number;
  };
  disassembly: { full: number; front: number; rear: number };
  geometry: Record<
    'opening' | 'simple' | 'medium' | 'complex' | 'veryComplex',
    number
  >;
  weldedReplacementReductionPct: number;
  conditions: {
    maxAgeYears: number;
    maxWearPct: number;
    paintingMaxAgeYearsLocalCis: number;
    paintingMaxAgeYearsForeign: number;
  };
}

export interface DefaultMaterial {
  name: string;
  unit: string;
  qty: number;
  price: number;
}

const cache = new Map<string, unknown>();
function load<T>(file: string): T {
  if (!cache.has(file)) {
    cache.set(
      file,
      JSON.parse(readFileSync(path.join(DATA_DIR, file), 'utf8')),
    );
  }
  return cache.get(file) as T;
}

export const normsBook = () => load<NormsBook>('norms-2013.json');
export const tqyTable = () => load<TqyTable>('tqy-coefficients.json');
/** Перевод сборника норм на узбекский: детали, операции, целые заголовки по номеру. */
interface NormsUz {
  parts: Record<string, string>;
  operations: Record<string, string>;
  titles: Record<string, string>;
}

const normsUz = () => load<NormsUz>('norms-uz.json');

const withoutDot = (s: string) => s.replace(/\.$/, '');

/**
 * Заголовок работы по-узбекски для документа: «Деталь — операция», как в
 * русском `normTitle`; для норм с разорванным при распознавании текстом —
 * готовый заголовок по номеру. Без перевода — русский заголовок.
 */
export function normTitleUz(
  norm: Pick<Norm, 'n' | 'part' | 'operation'>,
): string {
  const uz = normsUz();
  const fixed = uz.titles[String(norm.n)];
  if (fixed) return fixed;
  const part = withoutDot(uz.parts[norm.part] ?? norm.part);
  if (!norm.operation) return part;
  return `${part} — ${uz.operations[norm.operation] ?? norm.operation}`;
}

/** Часть автомобиля или вид повреждения: узбекский текст для документа и русская подсказка. */
export interface VehicleTerm {
  uz: string;
  ru: string;
  zone?: string;
}

/** Части автомобиля и виды повреждений (акт осмотра, подсказки запчастей). */
export const vehicleParts = () =>
  load<{ source: string; parts: VehicleTerm[]; damages: VehicleTerm[] }>(
    'vehicle-parts.json',
  );

export const defaultMaterials = () =>
  load<{ source: string; materials: DefaultMaterial[] }>('materials.json');
