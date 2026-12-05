/**
 * Слова и форматы для документов: сумма и дата прописью (русский и узбекский — кириллицей), деньги и дробные числа
 * как в заключениях и актах. Чистые функции без базы; перенесено из AvtoExpert Pro (`reports.format.ts`), русский — новый.
 * Узбекский на латинице — вместе с узбекским языком интерфейса (в самом конце плана).
 */

export type WordsLang = 'ru' | 'uz';

const MONTHS_UZ = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const MONTHS_RU_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

/** Год, месяц, день из даты: строка «ГГГГ-ММ-ДД…» читается как есть (без сдвига часового пояса), Date — по местному времени */
function dateParts(value: Date | string | null | undefined): { y: number; m: number; d: number } | null {
  if (!value) return null;
  if (typeof value === 'string') {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    if (m) {
      const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
      return mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? { y, m: mo, d } : null;
    }
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return { y: date.getFullYear(), m: date.getMonth() + 1, d: date.getDate() };
}

/** `2026 йил 11-май`; пустая строка, если даты нет или она неверная */
export function formatUzDate(value: Date | string | null | undefined): string {
  const p = dateParts(value);
  return p ? `${p.y} йил ${String(p.d).padStart(2, '0')}-${MONTHS_UZ[p.m - 1]}` : '';
}

/** `11 мая 2026 г.`; пустая строка, если даты нет или она неверная */
export function formatRuDate(value: Date | string | null | undefined): string {
  const p = dateParts(value);
  return p ? `${p.d} ${MONTHS_RU_GEN[p.m - 1]} ${p.y} г.` : '';
}

/** Целое с пробелами между тысячами: `319620` → `319 620` */
export function formatMoney(value: number | null | undefined): string {
  const n = Math.round(Number(value) || 0);
  return `${n < 0 ? '-' : ''}${String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}`;
}

/** Нормо-часы и количество: до 2 знаков, запятая как в заключениях (`2,35`) */
export function formatDecimal(value: number | null | undefined): string {
  const n = Math.round((Number(value) || 0) * 100) / 100;
  return String(n).replace('.', ',');
}

/* ---------- Узбекский (кириллица) ---------- */

const UZ_ONES = ['', 'бир', 'икки', 'уч', 'тўрт', 'беш', 'олти', 'етти', 'саккиз', 'тўққиз'];
const UZ_TENS = ['', 'ўн', 'йигирма', 'ўттиз', 'қирқ', 'эллик', 'олтмиш', 'етмиш', 'саксон', 'тўқсон'];
const UZ_SCALES = ['', 'минг', 'миллион', 'миллиард', 'триллион'];

function uzHundreds(n: number): string {
  const words: string[] = [];
  const h = Math.floor(n / 100);
  if (h > 0) words.push(h === 1 ? 'юз' : `${UZ_ONES[h]} юз`);
  const t = Math.floor((n % 100) / 10);
  if (t > 0) words.push(UZ_TENS[t]);
  const o = n % 10;
  if (o > 0) words.push(UZ_ONES[o]);
  return words.join(' ');
}

/** Целое числом прописью по-узбекски (кириллицей): `847280` → `саккиз юз қирқ етти минг икки юз саксон` */
export function numberToWordsUz(value: number): string {
  let n = Math.floor(Math.abs(Number(value) || 0));
  if (n === 0) return 'нол';
  const parts: string[] = [];
  let scale = 0;
  while (n > 0 && scale < UZ_SCALES.length) {
    const chunk = n % 1000;
    if (chunk > 0) {
      // 1000 — «минг», а 1 000 000 — «бир миллион»
      const chunkWords = chunk === 1 && scale === 1 ? '' : uzHundreds(chunk);
      parts.unshift([chunkWords, UZ_SCALES[scale]].filter(Boolean).join(' '));
    }
    n = Math.floor(n / 1000);
    scale += 1;
  }
  return parts.join(' ');
}

/* ---------- Русский ---------- */

const RU_ONES_M = ['', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];
const RU_ONES_F = ['', 'одна', 'две', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];
const RU_TEENS = ['десять', 'одиннадцать', 'двенадцать', 'тринадцать', 'четырнадцать', 'пятнадцать', 'шестнадцать', 'семнадцать', 'восемнадцать', 'девятнадцать'];
const RU_TENS = ['', '', 'двадцать', 'тридцать', 'сорок', 'пятьдесят', 'шестьдесят', 'семьдесят', 'восемьдесят', 'девяносто'];
const RU_HUNDREDS = ['', 'сто', 'двести', 'триста', 'четыреста', 'пятьсот', 'шестьсот', 'семьсот', 'восемьсот', 'девятьсот'];
/** Разряды: слово в трёх формах (1, 2–4, 5+) и род */
const RU_SCALES: Array<{ forms: [string, string, string]; female: boolean }> = [
  { forms: ['', '', ''], female: false },
  { forms: ['тысяча', 'тысячи', 'тысяч'], female: true },
  { forms: ['миллион', 'миллиона', 'миллионов'], female: false },
  { forms: ['миллиард', 'миллиарда', 'миллиардов'], female: false },
  { forms: ['триллион', 'триллиона', 'триллионов'], female: false },
];

function ruForm(n: number, forms: [string, string, string]): string {
  const m100 = n % 100;
  if (m100 >= 11 && m100 <= 14) return forms[2];
  const m10 = n % 10;
  return m10 === 1 ? forms[0] : m10 >= 2 && m10 <= 4 ? forms[1] : forms[2];
}

function ruHundreds(n: number, female: boolean): string {
  const words: string[] = [];
  if (n >= 100) words.push(RU_HUNDREDS[Math.floor(n / 100)]);
  const rest = n % 100;
  if (rest >= 10 && rest <= 19) words.push(RU_TEENS[rest - 10]);
  else {
    if (rest >= 20) words.push(RU_TENS[Math.floor(rest / 10)]);
    const o = rest % 10;
    if (o > 0) words.push((female ? RU_ONES_F : RU_ONES_M)[o]);
  }
  return words.join(' ');
}

/** Целое числом прописью по-русски: `21000` → `двадцать одна тысяча` (минус — «минус …») */
export function numberToWordsRu(value: number): string {
  const num = Math.trunc(Number(value) || 0);
  let n = Math.abs(num);
  if (n === 0) return 'ноль';
  const parts: string[] = [];
  let scale = 0;
  while (n > 0 && scale < RU_SCALES.length) {
    const chunk = n % 1000;
    if (chunk > 0) {
      const sc = RU_SCALES[scale];
      const words = ruHundreds(chunk, sc.female);
      parts.unshift(scale === 0 ? words : `${words} ${ruForm(chunk, sc.forms)}`);
    }
    n = Math.floor(n / 1000);
    scale += 1;
  }
  return `${num < 0 ? 'минус ' : ''}${parts.join(' ')}`;
}

/**
 * Сумма прописью: `500000` → «пятьсот тысяч сум» (русский) / «беш юз минг сўм» (узбекский, кириллица).
 * Копейки не бывают: суммы в Tillo целые. `capital` — первая буква заглавная, как в начале предложения.
 */
export function amountInWords(amount: number, lang: WordsLang = 'ru', capital = false): string {
  const text = lang === 'uz' ? `${numberToWordsUz(amount)} сўм` : `${numberToWordsRu(amount)} сум`;
  const signed = lang === 'uz' && amount < 0 ? `манфий ${text}` : text;
  return capital ? signed.charAt(0).toUpperCase() + signed.slice(1) : signed;
}
