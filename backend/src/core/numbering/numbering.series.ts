import { HttpError } from '../../middleware/errors.js';
import type { NumberSeries } from './numbering.types.js';

const all = new Map<string, NumberSeries>();

/** Подключить ряд номеров (отрасль — в src/modules.ts) */
export function registerNumberSeries(s: NumberSeries): void {
  if (!/^[a-z][a-z0-9_]{1,31}$/.test(s.key)) throw new Error(`Недопустимый ряд номеров: ${s.key}`);
  if (all.has(s.key)) throw new Error(`Ряд номеров «${s.key}» уже подключён`);
  all.set(s.key, s);
}

export function getSeries(key: string): NumberSeries {
  const s = all.get(key);
  if (!s) throw new HttpError(404, 'Такого ряда номеров нет');
  return s;
}

export const listSeries = (): NumberSeries[] => [...all.values()];
