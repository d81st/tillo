import { HttpError } from '../../middleware/errors.js';

/** Нормализация телефона Узбекистана к виду +998XXXXXXXXX. Пустая строка — телефона нет. */
export function normalizePhone(raw: string | null | undefined, field = 'phone'): string {
  const digits = (raw ?? '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 9) return `+998${digits}`;
  if (digits.length === 12 && digits.startsWith('998')) return `+${digits}`;
  throw new HttpError(400, 'Телефон в формате +998 XX XXX XX XX', 'VALIDATION', field);
}
