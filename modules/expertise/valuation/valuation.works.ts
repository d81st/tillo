/**
 * Работы по нормам времени: вид строки и её сумма.
 * Таблица «Ечиб – ўрнатиш» — `removal`, «Таъмирлаш ишлари» — `repair` и
 * `geometry` (правка геометрии кузова, п. 381–384 сборника норм).
 */
export const WORK_KINDS = ['removal', 'repair', 'geometry'] as const;
export type WorkKind = (typeof WORK_KINDS)[number];

/** Сумма работы: нормо-часы × количество × стоимость нормо-часа, до сума. */
export function workAmount(hours: number, qty: number | null | undefined, hourlyRate: number | null | undefined): number {
  // Пустое поле в форме — 0. Для обычного числа это часы × количество × ставка.
  return Math.round((hours || 0) * (qty ?? 1) * (hourlyRate || 0));
}

/** Сумма окраски или полировки: нормо-часы × нормо-час, до сума (количество здесь не участвует). */
export function paintAmount(hours: number | null | undefined, hourlyRate: number | null | undefined): number {
  return Math.round((hours || 0) * (hourlyRate || 0));
}
