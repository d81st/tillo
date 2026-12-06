import type { z } from 'zod';
import { HttpError } from '../../middleware/errors.js';
import { pool, query } from '../../db/pool.js';
import { audit } from '../lib/audit.js';
import type { Db } from '../lib/db.js';
import { dateParts, formatNumber, matchesDate, nextSequence, numberAround, parseNumber, periodRange, takenSequences, type DateParts } from '../lib/numbering.js';
import type { AuthUser } from '../../middleware/auth.js';
import { getSeries, listSeries } from './numbering.series.js';
import type { NumberingConfig, NumberingView } from './numbering.types.js';
import type { numberingConfigSchema } from './numbering.schema.js';

export async function getNumberingConfig(db: Db, seriesKey: string): Promise<NumberingConfig> {
  const s = getSeries(seriesKey);
  const { rows } = await db.query<{ pattern: string; reset: NumberingConfig['reset']; strict: boolean }>(
    'SELECT pattern, reset, strict FROM numbering_config WHERE business_id = app_business_id() AND series = $1',
    [seriesKey],
  );
  const r = rows[0];
  return r ? { pattern: r.pattern, reset: r.reset, strict: r.strict, custom: true } : { pattern: s.defaultPattern, reset: s.defaultReset, strict: s.defaultStrict ?? false, custom: false };
}

const today = () => new Date().toISOString().slice(0, 10);

function partsOf(iso: string | undefined): DateParts {
  const p = dateParts(iso ?? today());
  if (!p) throw new HttpError(400, 'Дата указана неверно', 'VALIDATION', 'date');
  return p;
}

/** Следующий свободный номер ряда на дату документа */
export async function nextNumber(db: Db, seriesKey: string, isoDate?: string): Promise<{ number: string; pattern: string }> {
  const s = getSeries(seriesKey);
  const cfg = await getNumberingConfig(db, seriesKey);
  const date = partsOf(isoDate);
  const { from, to } = periodRange(cfg.reset, date);
  const n = nextSequence(cfg.pattern, cfg.reset, date, await s.taken(db, from, to));
  return { number: formatNumber(cfg.pattern, date, n), pattern: cfg.pattern };
}

/**
 * Проверка номера, введённого вручную. В обычном режиме любой номер годится (подсказка не мешает работе);
 * в строгом — только по шаблону и с днём и месяцем документа.
 */
/** Шаблон для человека: {DD}-{N}/{MM}/07 → ДД-№/ММ/07 */
const humanPattern = (p: string) => p.replace(/\{DD\}/g, 'ДД').replace(/\{D\}/g, 'Д').replace(/\{MM\}/g, 'ММ').replace(/\{YYYY\}/g, 'ГГГГ').replace(/\{YY\}/g, 'ГГ').replace(/\{N+\}/g, '№');

export async function checkManualNumber(db: Db, seriesKey: string, number: string, isoDate: string): Promise<void> {
  const cfg = await getNumberingConfig(db, seriesKey);
  if (!cfg.strict || !number) return;
  const date = dateParts(isoDate);
  if (!date) return;
  if (!parseNumber(cfg.pattern, number)) {
    throw new HttpError(400, `Номер должен быть по шаблону ${humanPattern(cfg.pattern)} (например, ${formatNumber(cfg.pattern, date, 1)})`, 'VALIDATION', 'number');
  }
  if (!matchesDate(cfg.pattern, number, date)) {
    throw new HttpError(400, `Дата в номере не совпадает с датой дела — ожидается вида ${formatNumber(cfg.pattern, date, 1)}`, 'VALIDATION', 'number');
  }
}

export async function numberingView(seriesKey: string): Promise<NumberingView> {
  const s = getSeries(seriesKey);
  const cfg = await getNumberingConfig(pool, seriesKey);
  return {
    series: s.key,
    label: s.label,
    ...cfg,
    defaultPattern: s.defaultPattern,
    defaultReset: s.defaultReset,
    example: formatNumber(cfg.pattern, partsOf(undefined), 1),
  };
}

export async function numberingList(user: AuthUser): Promise<NumberingView[]> {
  return Promise.all(listSeries().filter((s) => user.modules.includes(s.module)).map((s) => numberingView(s.key)));
}

export async function saveNumberingConfig(seriesKey: string, d: z.infer<typeof numberingConfigSchema>, user: AuthUser): Promise<NumberingView> {
  const s = getSeries(seriesKey);
  if (!user.modules.includes(s.module)) throw new HttpError(404, 'Такого ряда номеров нет');
  const before = await getNumberingConfig(pool, seriesKey);
  await query(
    `INSERT INTO numbering_config (business_id, series, pattern, reset, strict, updated_at) VALUES (app_business_id(), $1, $2, $3, $4, now())
     ON CONFLICT (business_id, series) DO UPDATE SET pattern = EXCLUDED.pattern, reset = EXCLUDED.reset, strict = EXCLUDED.strict, updated_at = now()`,
    [seriesKey, d.pattern, d.reset, d.strict],
  );
  await audit(pool, user.id, 'numbering.config', 'business', user.businessId, { series: seriesKey, pattern: before.pattern, reset: before.reset, strict: before.strict }, { series: seriesKey, ...d });
  return numberingView(seriesKey);
}

export interface NumberInfo {
  pattern: string;
  strict: boolean;
  /** Текст перед порядковым номером и после него на эту дату («05-» и «/08/07»): экран собирает номер из них и введённого порядкового */
  prefix: string;
  suffix: string;
  /** Следующий свободный порядковый номер за период */
  next: number;
  /** Уже занятые порядковые номера периода */
  taken: number[];
}

/**
 * Всё, что нужно экрану для поля номера: части шаблона на дату, свободный номер и занятые. Дата меняется — части меняются
 * вслед за ней (день и месяц в номере всегда совпадают с датой документа). `excludeId` — документ, который правят сейчас.
 */
export async function numberInfo(db: Db, seriesKey: string, isoDate: string | undefined, excludeId?: number): Promise<NumberInfo> {
  const s = getSeries(seriesKey);
  const cfg = await getNumberingConfig(db, seriesKey);
  const date = partsOf(isoDate);
  const { from, to } = periodRange(cfg.reset, date);
  const takenList = await s.taken(db, from, to, excludeId);
  const { prefix, suffix } = numberAround(cfg.pattern, date);
  const taken = takenSequences(cfg.pattern, cfg.reset, date, takenList);
  return { pattern: cfg.pattern, strict: cfg.strict, prefix, suffix, next: nextSequence(cfg.pattern, cfg.reset, date, takenList), taken };
}
