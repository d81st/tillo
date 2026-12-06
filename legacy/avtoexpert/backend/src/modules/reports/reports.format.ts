/** Text formatting for values rendered into the Uzbek (Cyrillic) report template. */

const MONTHS_UZ = [
  'январь',
  'февраль',
  'март',
  'апрель',
  'май',
  'июнь',
  'июль',
  'август',
  'сентябрь',
  'октябрь',
  'ноябрь',
  'декабрь',
];

/** `2026 йил 11-май`; empty string for a missing or invalid date. */
export function formatUzDate(value: Date | string | null | undefined): string {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()} йил ${day}-${MONTHS_UZ[date.getMonth()]}`;
}

/** Integer with thousands separated by a space: `319620` → `319 620`. */
export function formatMoney(value: number | null | undefined): string {
  const n = Math.round(Number(value) || 0);
  return `${n < 0 ? '-' : ''}${String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}`;
}

/** Нормо-часы и количество: до 2 знаков, запятая как в заключениях (`2,35`). */
export function formatDecimal(value: number | null | undefined): string {
  const n = Math.round((Number(value) || 0) * 100) / 100;
  return String(n).replace('.', ',');
}

const ONES = [
  '',
  'бир',
  'икки',
  'уч',
  'тўрт',
  'беш',
  'олти',
  'етти',
  'саккиз',
  'тўққиз',
];
const TENS = [
  '',
  'ўн',
  'йигирма',
  'ўттиз',
  'қирқ',
  'эллик',
  'олтмиш',
  'етмиш',
  'саксон',
  'тўқсон',
];
const SCALES = ['', 'минг', 'миллион', 'миллиард', 'триллион'];

function hundredsToWords(n: number): string {
  const words: string[] = [];
  const h = Math.floor(n / 100);
  if (h > 0) words.push(h === 1 ? 'юз' : `${ONES[h]} юз`);
  const t = Math.floor((n % 100) / 10);
  if (t > 0) words.push(TENS[t] as string);
  const o = n % 10;
  if (o > 0) words.push(ONES[o] as string);
  return words.join(' ');
}

/** Uzbek (Cyrillic) words for a non-negative integer: `847280` → `саккиз юз қирқ етти минг икки юз саксон`. */
export function numberToWordsUz(value: number): string {
  let n = Math.floor(Math.abs(Number(value) || 0));
  if (n === 0) return 'нол';
  const parts: string[] = [];
  let scale = 0;
  while (n > 0 && scale < SCALES.length) {
    const chunk = n % 1000;
    if (chunk > 0) {
      const scaleWord = SCALES[scale];
      // 1000 is «минг», but 1 000 000 is «бир миллион».
      const chunkWords =
        chunk === 1 && scale === 1 ? '' : hundredsToWords(chunk);
      parts.unshift([chunkWords, scaleWord].filter(Boolean).join(' '));
    }
    n = Math.floor(n / 1000);
    scale += 1;
  }
  return parts.join(' ');
}
