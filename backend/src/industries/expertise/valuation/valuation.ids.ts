/**
 * Форматы идентификаторов автомобиля и владельца — одни правила и при сохранении на сервере, и в проверке «заполнено»
 * (те же регулярки, что в форме AvtoExpert Pro). Чистый код.
 */

/** VIN: 17 знаков, латиница без I, O, Q и цифры (ISO 3779) */
export const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
/** Техпаспорт: серия из 2–3 латинских букв, пробел, номер из 6–7 цифр (AAF 1234567) */
export const TECH_PASSPORT_RE = /^[A-Z]{2,3} \d{6,7}$/;
/** Номер двигателя: цифры, у иномарок с буквами («F16D3 123456») */
export const ENGINE_NUMBER_RE = /^[A-Z0-9][A-Z0-9 *./-]{2,24}$/;

/** Ф.И.О. или название организации: кириллица (с ў, қ, ғ, ҳ) или латиница (с oʻ, gʻ), не меньше двух слов */
export const OWNER_NAME_RE = /^[\p{L}"«„][\p{L}\p{M}0-9 .,'ʻʼ’‘`"«»„“()&№-]*$/u;

/** Что не так с именем владельца; null — всё верно. Пустое имя здесь не ошибка (черновик): «заполнено» проверит отдельно */
export function ownerNameError(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (!OWNER_NAME_RE.test(v)) return 'Только буквы (кириллица или латиница), пробелы, дефис и апостроф';
  if (v.split(/\s+/).filter((w) => /\p{L}/u.test(w)).length < 2) return 'Укажите фамилию и имя полностью';
  return null;
}

/**
 * Буквы в госномере, VIN, техпаспорте и номере двигателя — латинские. Кириллицу, похожую на латиницу (А, В, Е, К, М, Н, О, Р,
 * С, Т, Х, У), заменяем сами: раскладку при вводе легко перепутать, а номер с русской «А» не найдёт ни ГАИ, ни поиск.
 */
const LOOKALIKE: Record<string, string> = { А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', Х: 'X', У: 'Y' };
export const latinUpper = (raw: string): string => raw.toUpperCase().replace(/[АВЕКМНОРСТХУ]/g, (c) => LOOKALIKE[c] ?? c);

// --- Госномер ---

/** Код региона: 01–99 (01 Ташкент, 30 Самарканд, 80 Бухара…) */
const REGION = '(?!00)\\d{2}';

export const PLATE_KINDS = ['private', 'legal', 'foreign_person', 'foreign_company', 'diplomatic', 'personal', 'other'] as const;
export type PlateKind = (typeof PLATE_KINDS)[number];

interface PlateFormat {
  label: string;
  example: string;
  /** Номер без разделителей: регион + серия; null — любой разумный */
  re: RegExp | null;
}

/** Форматы госномеров Узбекистана (стандарт 2008 года и именные номера с 2026). В заключении номер пишется как в техпаспорте: «30/A407KB» */
export const PLATE_FORMATS: Record<PlateKind, PlateFormat> = {
  private: { label: 'Физическое лицо (01 A 123 BC)', example: '30/A407KB', re: new RegExp(`^(${REGION})([A-Z]\\d{3}[A-Z]{2})$`) },
  legal: { label: 'Юридическое лицо (01 123 ABC)', example: '30/123ABC', re: new RegExp(`^(${REGION})(\\d{3}[A-Z]{3})$`) },
  foreign_person: { label: 'Иностранный гражданин (01 H 123456, буква всегда H)', example: '01/H123456', re: new RegExp(`^(${REGION})(H\\d{6})$`) },
  foreign_company: { label: 'Иностранная компания (01 M 123456, буква всегда M)', example: '01/M123456', re: new RegExp(`^(${REGION})(M\\d{6})$`) },
  diplomatic: { label: 'Дипломатический (CMD, D, T + цифры)', example: '01/D123', re: new RegExp(`^(${REGION})((?:CMD|D|T)\\d{3,6})$`) },
  personal: { label: 'Именной, с 2026 года (до 6 букв и цифр)', example: '30/SARVAR', re: new RegExp(`^(${REGION})([A-Z0-9]{1,6})$`) },
  other: { label: 'Другой формат (транзитный, старый и т. п.)', example: 'как в техпаспорте', re: null },
};

const compact = (raw: string) => latinUpper(raw).replace(/[\s/\\\-_.]/g, '');

function matchPlate(raw: string, kind: PlateKind): RegExpMatchArray | null {
  const re = PLATE_FORMATS[kind].re;
  return re ? compact(raw).match(re) : null;
}

/** Вид номера по введённому значению; `other`, если ни один формат не подошёл */
export function detectPlateKind(raw: string | null | undefined): PlateKind {
  if (!raw) return 'private';
  return PLATE_KINDS.find((k) => k !== 'other' && matchPlate(raw, k)) ?? 'other';
}

/** Номер в виде «30/A407KB»; если формат не совпал — как ввели, заглавными латиницей */
export function formatPlate(raw: string, kind: PlateKind): string {
  const m = matchPlate(raw, kind);
  return m ? `${m[1]}/${m[2]}` : latinUpper(raw).trim();
}

/** Шаблон номера по виду: `9` — цифра, `A` — буква, остальное ставится само («/» после региона, H и M у иностранцев) */
const PLATE_MASKS: Partial<Record<PlateKind, string>> = { private: '99/A999AA', legal: '99/999AAA', foreign_person: '99/H999999', foreign_company: '99/M999999' };

/** Ввод по шаблону: лишние и неподходящие знаки отбрасываются */
function applyMask(chars: string, mask: string): string {
  let out = '';
  let i = 0;
  for (const token of mask) {
    if (token === '9' || token === 'A') {
      const ok = token === '9' ? /\d/ : /[A-Z]/;
      while (i < chars.length && !ok.test(chars[i] ?? '')) i++;
      if (i >= chars.length) break;
      out += chars[i++];
    } else {
      // Постоянный знак ставится, только когда дальше есть ввод
      if (i >= chars.length) break;
      out += token;
      if (chars[i] === token) i++;
    }
  }
  return out;
}

/**
 * Маска госномера при наборе: только подходящие знаки и не длиннее номера («30a407kb» → «30/A407KB»,
 * «01123456» у иностранца → «01/H123456»). Для «другого формата» — заглавные латинские буквы, цифры, пробел, «/», «-».
 */
export function maskPlate(raw: string, kind: PlateKind): string {
  const upper = latinUpper(raw);
  if (kind === 'other') return upper.replace(/[^A-Z0-9 /-]/g, '').slice(0, 15);
  const chars = compact(upper).replace(/[^A-Z0-9]/g, '');
  const mask = PLATE_MASKS[kind];
  if (mask) return applyMask(chars, mask);
  const region = applyMask(chars, '99');
  if (region.length < 2 || chars.length <= 2) return region;
  const rest = chars.slice(2);
  if (kind === 'diplomatic') {
    // CMD, D или T, затем до 6 цифр
    const prefix = rest.match(/^(CMD|CM|C|D|T)/)?.[0] ?? '';
    const digits = rest.slice(prefix.length).replace(/\D/g, '').slice(0, 6);
    return `${region}/${prefix}${prefix === 'C' || prefix === 'CM' ? '' : digits}`;
  }
  // Именной: до 6 латинских букв и цифр
  return `${region}/${rest.slice(0, 6)}`;
}

/** Текст ошибки или `null`, если номер подходит под выбранный вид. Пустой номер — «Укажите госномер» */
export function plateError(raw: string, kind: PlateKind): string | null {
  if (!raw.trim()) return 'Укажите госномер';
  if (kind === 'other') return /^[A-Z0-9][A-Z0-9 /-]{2,14}$/.test(latinUpper(raw).trim()) ? null : 'Только латинские буквы, цифры, пробел, «/» и «-», до 15 знаков';
  if (matchPlate(raw, kind)) return null;
  return `Формат номера: ${PLATE_FORMATS[kind].example}. Код региона — 2 цифры`;
}

/**
 * Номер для записи в дело (сервер): вид определяется по значению, подходящий формат приводится к «30/A407KB», остальное —
 * как «другой формат». Возвращает номер или текст ошибки; пустое — пусто (черновик).
 */
export function normalizePlate(raw: string): { plate: string; error: string | null } {
  const v = raw.trim();
  if (!v) return { plate: '', error: null };
  const kind = detectPlateKind(v);
  const plate = formatPlate(v, kind).replace(/\s+/g, kind === 'other' ? ' ' : '');
  return { plate, error: kind === 'other' ? plateError(plate, 'other') : null };
}

// --- VIN, техпаспорт, номер двигателя: ввод ---

/** VIN при наборе: латиница и цифры без I, O, Q, до 17 знаков */
export const maskVin = (raw: string): string => latinUpper(raw).replace(/[^A-HJ-NPR-Z0-9]/g, '').slice(0, 17);

/** Номер двигателя при наборе: латиница, цифры, пробел и знаки «* . / -», до 25 знаков */
export const maskEngineNumber = (raw: string): string => latinUpper(raw).replace(/[^A-Z0-9 *./-]/g, '').slice(0, 25);

/** Маска техпаспорта: в начале только буквы (до трёх), затем только цифры (до семи), пробел ставится сам: «aaf1234567» → «AAF 1234567» */
export function maskTechPassport(raw: string): string {
  const chars = latinUpper(raw).replace(/[^A-Z0-9]/g, '');
  const series = chars.match(/^[A-Z]{0,3}/)?.[0] ?? '';
  const digits = chars.slice(series.length).replace(/\D/g, '').slice(0, 7);
  return series && digits ? `${series} ${digits}` : series + digits;
}

/** Знак модельного года (10-я позиция VIN) повторяется каждые 30 лет */
const VIN_YEAR_CHARS = 'ABCDEFGHJKLMNPRSTVWXY123456789';

/** Годы, которые кодирует 10-й знак VIN (1980–2039); пусто, если знак не годовой */
export function vinModelYears(vin: string): number[] {
  const i = VIN_YEAR_CHARS.indexOf(vin.charAt(9).toUpperCase());
  if (vin.length < 10 || i < 0) return [];
  return [1980 + i, 2010 + i];
}

/** Год выпуска не позже следующего года (модели выходят заранее) */
export const maxCarYear = (now = new Date()) => now.getFullYear() + 1;
