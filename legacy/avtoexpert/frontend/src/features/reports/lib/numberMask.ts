/**
 * Маска чисел в полях мастера: тысячи через пробел («42 000»), дробная часть
 * через запятую («1,8»). Точку при вводе принимаем как запятую.
 */

const GROUP = ' ';

function groupDigits(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, GROUP);
}

/**
 * Приводит набранный текст к виду маски. Незаконченный ввод («1,») сохраняется,
 * чтобы можно было дописать дробную часть.
 */
export function maskNumberInput(raw: string, decimals: boolean, group = true): string {
  const fmt = group ? groupDigits : (d: string) => d;
  const cleaned = raw.replace(/[^\d.,]/g, '');
  const sep = decimals ? cleaned.search(/[.,]/) : -1;
  const intPart = (sep === -1 ? cleaned : cleaned.slice(0, sep)).replace(/\D/g, '');
  // «007» → «7», но одиночный ноль остаётся.
  const intNorm = intPart.replace(/^0+(?=\d)/, '');
  if (sep === -1) return fmt(intNorm);
  const frac = cleaned.slice(sep + 1).replace(/\D/g, '');
  return `${fmt(intNorm || '0')},${frac}`;
}

/** Текст поля → число; пустое поле → `undefined`. */
export function parseMaskedNumber(text: string): number | undefined {
  const normalized = text.replace(/\s/g, '').replace(',', '.');
  if (normalized === '' || normalized === '.') return undefined;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : undefined;
}

/** Число → текст маски («125000» → «125 000», 1.8 → «1,8»). */
export function formatMaskedNumber(value: unknown, decimals: boolean, group = true): string {
  if (value === null || value === undefined || value === '') return '';
  const n = typeof value === 'number' ? value : parseMaskedNumber(String(value));
  if (n === undefined || !Number.isFinite(n)) return '';
  const [int = '', frac] = String(Math.abs(n)).split('.');
  const body = (group ? groupDigits(int) : int) + (decimals && frac ? `,${frac}` : '');
  return n < 0 ? `-${body}` : body;
}

/**
 * Позиция курсора после маски: столько же цифр и запятых слева от курсора,
 * сколько было до форматирования. Иначе курсор прыгал бы в конец поля.
 */
export function caretAfterMask(raw: string, caret: number, masked: string): number {
  const significant = raw.slice(0, caret).replace(/[^\d.,]/g, '').length;
  if (significant === 0) return 0;
  let seen = 0;
  for (let i = 0; i < masked.length; i++) {
    if (/[\d,]/.test(masked[i] ?? '')) seen++;
    if (seen === significant) return i + 1;
  }
  return masked.length;
}
