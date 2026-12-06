/**
 * Какая колонка сборника норм применяется к модели. Модели из сборника берут
 * свою колонку; для остальных методика (MBS-15, п. 82, 60555) разрешает нормы
 * модели-аналога — берём аналог по классу автомобиля.
 */
import type { CarClass } from '../reports/index.js';
import { NORM_COLUMN_LABELS, type NormColumn } from './referenceData.js';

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
