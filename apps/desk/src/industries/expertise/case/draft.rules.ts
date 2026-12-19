import { ENGINE_NUMBER_RE, TECH_PASSPORT_RE, VIN_RE, detectPlateKind, ownerNameError, plateError, type CaseDetails } from '@expertise-valuation';
import type { ExpertiseCase } from '../expertise.types';

/** Основные данные дела, которые правятся в форме заключения (хранятся в самом деле, а не в данных заключения) */
export interface Basics {
  carModel: string;
  carYear: number | null;
  plate: string;
  vin: string;
  mileage: number | null;
  ownerName: string;
}
export type SaveState = 'saved' | 'saving' | 'error';

/** Правка не сохранена, потому что те же поля уже изменил кто-то другой */
export interface EditConflict {
  keys: string[];
  message: string;
}

/**
 * Поле с недописанным или неверным значением: на сервер не уходит (иначе одно поле на середине набора — «AAF 12» — не давало бы
 * сохранить остальные), остаётся на экране и подсвечивается; сервер всё равно проверяет сам.
 */
export const badBasic = (key: keyof Basics, v: unknown): boolean => {
  const t = String(v ?? '').trim();
  if (!t) return false;
  if (key === 'plate') return plateError(t, detectPlateKind(t)) !== null;
  if (key === 'vin') return !VIN_RE.test(t);
  if (key === 'ownerName') return ownerNameError(t) !== null;
  return false;
};
export const badDetail = (key: keyof CaseDetails, v: unknown): boolean => {
  const t = String(v ?? '').trim();
  if (!t) return false;
  if (key === 'techPassport') return !TECH_PASSPORT_RE.test(t);
  if (key === 'engineNumber') return !ENGINE_NUMBER_RE.test(t);
  return false;
};

export const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export const basicsOf = (c: ExpertiseCase): Basics => ({ carModel: c.carModel, carYear: c.carYear, plate: c.plate, vin: c.vin, mileage: c.mileage, ownerName: c.ownerName });

/** Заменить элемент списка по номеру */
export function patchAt<T>(list: readonly T[], i: number, patch: Partial<T>): T[] {
  return list.map((x, j) => (j === i ? { ...x, ...patch } : x));
}
export function removeAt<T>(list: readonly T[], i: number): T[] {
  return list.filter((_, j) => j !== i);
}
