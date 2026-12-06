/**
 * Куда в заключении идёт работа из сборника норм. Это подсказка для шага 4:
 * эксперт может перенести строку в другую таблицу.
 * - `removal` — снятие-установка, замена (таблица «Ечиб – ўрнатиш»);
 * - `repair` — ремонт детали, `geometry` — правка геометрии кузова (п. 381–384)
 *   (таблица «Таъмирлаш ишлари»);
 * - `paint`, `polish` — окраска и полировка (раздел «Бўёқлаш ишлари»).
 */
import type { Norm } from './referenceData.js';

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
