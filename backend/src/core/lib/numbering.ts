/**
 * Нумерация документов: шаблон номера, разбор чужого номера по шаблону и «следующий свободный». Чистые функции без базы.
 *
 * Шаблон — обычный текст с метками: `{DD}` день из двух цифр (05), `{D}` день без нуля (5), `{MM}` месяц из двух цифр, `{YY}` год из
 * двух цифр, `{YYYY}` год из четырёх, `{N}` порядковый номер (`{NN}`, `{NNN}` — с нулями слева до 2, 3 знаков). Всё остальное —
 * постоянные знаки: номер заключения AvtoExpert Pro «05-1/08/07» — это `{DD}-{N}/{MM}/07` (07 — постоянный код). Порядковый номер начинается заново каждый день, месяц, год или никогда (`reset`).
 */

export const RESET_PERIODS = ['day', 'month', 'year', 'never'] as const;
export type ResetPeriod = (typeof RESET_PERIODS)[number];

/** Дата документа: год, месяц (1–12), день */
export interface DateParts {
  y: number;
  m: number;
  d: number;
}

/** «ГГГГ-ММ-ДД» → части даты; null, если строка не дата */
export function dateParts(iso: string): DateParts | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const real = new Date(Date.UTC(y, mo - 1, d));
  return real.getUTCFullYear() === y && real.getUTCMonth() === mo - 1 && real.getUTCDate() === d ? { y, m: mo, d } : null;
}

type Token = { kind: 'DD' | 'D' | 'MM' | 'YY' | 'YYYY' | 'N'; width: number } | { kind: 'text'; text: string };

const TOKEN = /\{(DD|D|MM|YYYY|YY|N+)\}/g;
const MAX_PATTERN = 40;

/** Шаблон → части. Бросает Error с понятным текстом, если шаблон негодный */
export function compilePattern(pattern: string): Token[] {
  const p = pattern.trim();
  if (!p) throw new Error('Шаблон номера пустой');
  if (p.length > MAX_PATTERN) throw new Error(`Шаблон длиннее ${MAX_PATTERN} знаков`);
  const tokens: Token[] = [];
  let last = 0;
  for (const m of p.matchAll(TOKEN)) {
    if (m.index > last) tokens.push({ kind: 'text', text: p.slice(last, m.index) });
    tokens.push(m[1].startsWith('N') ? { kind: 'N', width: m[1].length } : { kind: m[1] as 'DD' | 'D' | 'MM' | 'YY' | 'YYYY', width: 0 });
    last = m.index + m[0].length;
  }
  if (last < p.length) tokens.push({ kind: 'text', text: p.slice(last) });
  if (tokens.some((t) => t.kind === 'text' && /[{}]/.test(t.text))) throw new Error('Неизвестная метка в шаблоне: допустимы {DD}, {D}, {MM}, {YY}, {YYYY}, {N}');
  if (tokens.filter((t) => t.kind === 'N').length !== 1) throw new Error('В шаблоне должна быть одна метка порядкового номера {N}');
  // Два числа подряд без знака между ними разобрать нельзя: «{DD}{N}» — это 1-2 или 12-?
  for (let i = 1; i < tokens.length; i++) if (tokens[i].kind !== 'text' && tokens[i - 1].kind !== 'text') throw new Error('Между метками нужен знак: дефис, косая черта, точка');
  return tokens;
}

const pad = (n: number, w: number) => String(n).padStart(w, '0');

/** Номер по шаблону для даты и порядкового номера */
export function formatNumber(pattern: string, date: DateParts, n: number): string {
  return compilePattern(pattern)
    .map((t) => {
      if (t.kind === 'text') return t.text;
      if (t.kind === 'DD') return pad(date.d, 2);
      if (t.kind === 'D') return String(date.d);
      if (t.kind === 'MM') return pad(date.m, 2);
      if (t.kind === 'YY') return pad(date.y % 100, 2);
      if (t.kind === 'YYYY') return String(date.y);
      return pad(n, t.width);
    })
    .join('');
}

export interface ParsedNumber {
  n: number;
  d?: number;
  m?: number;
  /** Год: из двух цифр — 2000+YY */
  y?: number;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Разобрать номер по шаблону; null — номер не по шаблону */
export function parseNumber(pattern: string, text: string): ParsedNumber | null {
  const tokens = compilePattern(pattern);
  const order: Array<'DD' | 'D' | 'MM' | 'YY' | 'YYYY' | 'N'> = [];
  const re = new RegExp(
    `^${tokens
      .map((t) => {
        if (t.kind === 'text') return escapeRe(t.text);
        order.push(t.kind);
        return t.kind === 'YYYY' ? '(\\d{4})' : t.kind === 'YY' ? '(\\d{2})' : t.kind === 'N' ? `(\\d{${Math.max(1, t.width)},6})` : '(\\d{1,2})';
      })
      .join('')}$`,
  );
  const m = re.exec(text.trim());
  if (!m) return null;
  const out: ParsedNumber = { n: 0 };
  order.forEach((k, i) => {
    const v = Number(m[i + 1]);
    if (k === 'N') out.n = v;
    else if (k === 'DD' || k === 'D') out.d = v;
    else if (k === 'MM') out.m = v;
    else if (k === 'YY') out.y = 2000 + v;
    else out.y = v;
  });
  return out.n > 0 ? out : null;
}

/** Начало и конец периода, в котором порядковый номер считается заново: границы включительно, «ГГГГ-ММ-ДД» */
export function periodRange(reset: ResetPeriod, date: DateParts): { from: string; to: string } {
  const iso = (y: number, m: number, d: number) => `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`;
  if (reset === 'day') return { from: iso(date.y, date.m, date.d), to: iso(date.y, date.m, date.d) };
  if (reset === 'month') return { from: iso(date.y, date.m, 1), to: iso(date.y, date.m, new Date(Date.UTC(date.y, date.m, 0)).getUTCDate()) };
  if (reset === 'year') return { from: iso(date.y, 1, 1), to: iso(date.y, 12, 31) };
  return { from: '0001-01-01', to: '9999-12-31' };
}

/** Номер относится к периоду даты: метки даты в номере совпадают с датой (метки, которых в шаблоне нет, не проверяются) */
function samePeriod(p: ParsedNumber, reset: ResetPeriod, date: DateParts): boolean {
  if (reset === 'never') return true;
  if (p.y !== undefined && p.y !== date.y) return false;
  if (reset === 'year') return true;
  if (p.m !== undefined && p.m !== date.m) return false;
  if (reset === 'month') return true;
  return p.d === undefined || p.d === date.d;
}

/**
 * Следующий порядковый номер: больше всех занятых в периоде. `taken` — номера документов периода (любые строки: не по
 * шаблону пропускаются). Дыры не заполняются: удалённый номер повторно не выдаётся.
 */
export function nextSequence(pattern: string, reset: ResetPeriod, date: DateParts, taken: readonly string[]): number {
  let max = 0;
  for (const t of taken) {
    const p = parseNumber(pattern, t);
    if (p && samePeriod(p, reset, date) && p.n > max) max = p.n;
  }
  return max + 1;
}

/** Занятые порядковые номера периода по возрастанию (номера не по шаблону и другого периода пропускаются) */
export function takenSequences(pattern: string, reset: ResetPeriod, date: DateParts, taken: readonly string[]): number[] {
  const out: number[] = [];
  for (const t of taken) {
    const p = parseNumber(pattern, t);
    if (p && samePeriod(p, reset, date)) out.push(p.n);
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

/** Нарушает ли номер правило «метки даты в номере совпадают с датой документа» (для строгого режима) */
export function matchesDate(pattern: string, text: string, date: DateParts): boolean {
  const p = parseNumber(pattern, text);
  return !!p && (p.d === undefined || p.d === date.d) && (p.m === undefined || p.m === date.m) && (p.y === undefined || p.y === date.y);
}

/** Текст шаблона до порядкового номера и после него на дату: «{DD}-{N}/{MM}/07» на 5 августа → «05-» и «/08/07» */
export function numberAround(pattern: string, date: DateParts): { prefix: string; suffix: string } {
  const tokens = compilePattern(pattern);
  const i = tokens.findIndex((t) => t.kind === 'N');
  const part = (list: Token[]) =>
    list
      .map((t) => (t.kind === 'text' ? t.text : t.kind === 'N' ? '' : formatNumber(`{${t.kind}}-{N}`, date, 1).split('-')[0]))
      .join('');
  return { prefix: part(tokens.slice(0, i)), suffix: part(tokens.slice(i + 1)) };
}
