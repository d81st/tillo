/**
 * Работы шага 4 по нормам времени «Узавтотеххизмат» 2013. Формула суммы та
 * же, что у сервера (`backend/src/modules/reports/reports.works.ts`); итоговые суммы
 * пересчитывает сервер при сохранении.
 */
export const WORK_KINDS = ['removal', 'repair', 'geometry'] as const;
export type WorkKind = (typeof WORK_KINDS)[number];

export const WORK_KIND_LABELS: Record<WorkKind, string> = {
  removal: 'Снятие-установка',
  repair: 'Ремонт',
  geometry: 'Геометрия кузова',
};

/** Вид работы в сборнике: три вида работ плюс окраска и полировка. */
export type NormKind = WorkKind | 'paint' | 'polish';

export const NORM_KIND_LABELS: Record<NormKind, string> = {
  ...WORK_KIND_LABELS,
  paint: 'Окраска',
  polish: 'Полировка',
};

/** Колонки сборника норм (модели GM Uzbekistan). */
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

/** Сумма работы: нормо-часы × количество × стоимость нормо-часа, до сума. */
export function workAmount(
  hours: number,
  qty: number | null | undefined,
  hourlyRate: number | null | undefined,
): number {
  // Пустое поле в форме — 0. Для обычного числа это часы × количество × ставка.
  return Math.round((hours || 0) * (qty ?? 1) * (hourlyRate || 0));
}
