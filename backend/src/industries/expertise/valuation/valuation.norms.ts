/**
 * Нормы времени: какая колонка сборника применяется к модели и куда в заключении идёт работа. Чистые функции без данных
 * (сами нормы — `valuation.server.ts`: они весят полмегабайта и нужны только серверу).
 */
import { carModelInfo } from './valuation.models.js';
import type { CarClass } from './valuation.mbs15.js';
import { NORM_COLUMN_LABELS, type Norm, type NormColumn } from './valuation.types.js';

/*
 * Какая колонка сборника норм применяется к модели. Модели из сборника берут
 * свою колонку; для остальных методика (MBS-15, п. 82, 60555) разрешает нормы
 * модели-аналога — берём аналог по классу автомобиля.
 */
/** Подстрока названия модели → своя колонка сборника (порядок важен). */
const OWN_COLUMN: readonly [RegExp, NormColumn][] = [
  [/matiz\s*best/i, 'matiz_best'],
  [/matiz/i, 'matiz'],
  [/tico/i, 'tico'],
  [/damas/i, 'damas'],
  [/spark/i, 'spark'],
  [/lacetti|gentra/i, 'lacetti'],
  [/captiva|kaptiva/i, 'captiva'],
  [/tacuma|takuma/i, 'tacuma'],
  [/epica|epika/i, 'epica'],
  // «Nexia 3» — другая машина (Aveo), в сборнике её нет.
  [/nexia(?!\s*3)/i, 'nexia_sohc'],
];

/** Класс автомобиля для моделей из сборника (по описаниям классов в приложении 8: A — Spark, Matiz, Tico, Damas; D — Nexia, Lacetti, Cobalt; E — Epica, Malibu, Camry; SUV2 — Captiva) */
const CLASS_OF_COLUMN: Record<NormColumn, CarClass> = {
  nexia_sohc: 'D',
  nexia_dohc: 'D',
  damas: 'A',
  tico: 'A',
  matiz: 'A',
  matiz_best: 'A',
  spark: 'A',
  lacetti: 'D',
  captiva: 'SUV2',
  tacuma: 'MPV',
  epica: 'E',
};
/** Модели, которых нет в сборнике норм, но класс которых определён однозначно */
const EXTRA_CLASS: readonly [RegExp, CarClass][] = [
  [/cobalt|kobalt/i, 'D'],
  [/malibu|malibo/i, 'E'],
  [/camry|kamri/i, 'E'],
];

/**
 * Подсказка класса автомобиля по названию модели; null — не знаем (эксперт выберет сам). Только подсказка: класс
 * определяет износ по приложению 8, поэтому ставит его эксперт, а не программа.
 */
export function suggestCarClass(carModel: string | null | undefined): CarClass | null {
  const text = carModel ?? '';
  // Сначала список моделей из AvtoExpert Pro (класс, длина, сборка), потом общие признаки по названию
  const known = carModelInfo(text);
  if (known) return known.carClass;
  const own = OWN_COLUMN.find(([re]) => re.test(text));
  if (own) return CLASS_OF_COLUMN[own[1]];
  return EXTRA_CLASS.find(([re]) => re.test(text))?.[1] ?? null;
}

/** Аналог по классу для моделей, которых нет в сборнике. */
const CLASS_ANALOG: Record<CarClass, NormColumn> = {
  A: 'spark',
  B: 'lacetti',
  C: 'lacetti',
  D: 'lacetti',
  E: 'epica',
  F: 'epica',
  SUV1: 'captiva',
  SUV2: 'captiva',
  MPV: 'tacuma',
};

export interface NormColumnChoice {
  column: NormColumn;
  label: string;
  /** Нормы взяты у модели-аналога. */
  byAnalog: boolean;
}

export function normColumnFor(
  carModel: string | null | undefined,
  carClass: CarClass | null | undefined,
): NormColumnChoice | null {
  const own = OWN_COLUMN.find(([re]) => re.test(carModel ?? ''));
  if (own)
    return {
      column: own[1],
      label: NORM_COLUMN_LABELS[own[1]],
      byAnalog: false,
    };
  if (!carClass) return null;
  const column = CLASS_ANALOG[carClass];
  return { column, label: NORM_COLUMN_LABELS[column], byAnalog: true };
}

/**
 * Куда в заключении идёт работа из сборника норм. Это подсказка для шага 4:
 * эксперт может перенести строку в другую таблицу.
 * - `removal` — снятие-установка, замена (таблица «Ечиб – ўрнатиш»);
 * - `repair` — ремонт детали, `geometry` — правка геометрии кузова (п. 381–384)
 *   (таблица «Таъмирлаш ишлари»);
 * - `paint`, `polish` — окраска и полировка (раздел «Бўёқлаш ишлари»).
 */
export const NORM_KINDS = [
  'removal',
  'repair',
  'geometry',
  'paint',
  'polish',
] as const;
export type NormKind = (typeof NORM_KINDS)[number];

/** Правка перекосов проёмов и кузова в сборе. */
const GEOMETRY_NORMS = new Set([381, 382, 383, 384]);

export function normKind(
  norm: Pick<Norm, 'n' | 'group' | 'part' | 'operation'>,
): NormKind {
  const text = `${norm.part} ${norm.operation}`.toLowerCase();
  if (GEOMETRY_NORMS.has(norm.n)) return 'geometry';
  if (text.startsWith('полировка')) return 'polish';
  if (/ремонт|рем\.|рем\s|устранение|выправление/.test(text)) return 'repair';
  if (text.includes('окраск') || norm.group === 'Покрасочный работы') {
    return 'paint';
  }
  return 'removal';
}
