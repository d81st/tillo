import type { Db } from '../lib/db.js';
import type { ModuleKey } from '../lib/modules.js';
import type { Permission } from '../lib/permissions.js';
import type { ReportFilter, Where } from './reports.filter.js';

/**
 * Часть отчёта, которую приносит модуль отрасли (ядро + модули, шаг 2).
 *
 * Ядро считает своё — бар и склад, расходы, долги, кассу по журналу оплат — и складывает части отраслей, не зная,
 * что в них: поля частей идут в ответ как есть (sessionsCount, roomsRevenue …), выручка, скидки, себестоимость и
 * чеки — в общие итоги. Модуль кладёт свою часть в `<модуль>.report.ts`, подключение — `src/modules.ts`.
 */
export interface ReportPart {
  /** Модуль-владелец (для журнала и проверок) */
  module: string;
  /** Оплаты отрасли в журнале payments: в какую строку кассы они идут */
  payments?: PaymentLine[];
  /** Продажи бара в чеке отрасли (sales.ref_type): когда они считаются и не входят ли уже в выручку отрасли */
  sales?: SaleLine;
  /** Строка кассы для денег мимо журнала (direct в numbers) — чтобы она была в отчёте и нулём */
  directChannel?: string;
  /** Деньги отрасли за период или смену */
  numbers?(db: Db, f: ReportFilter, ctx: NumbersContext): Promise<PartNumbers>;
  /**
   * Из каких строк сложилась выручка из numbers: по ним ядро само раскладывает её по часам, дням и сотрудникам. Без этого итог
   * верный, а графики — нет (учебник, глава 64). Не нужно, если срезы часть делает сама (report).
   */
  earned?: Earned;
  /** Поля из numbers, которые шапка показывает в «Сегодня» */
  headline?: string[];
  /** Срезы полного отчёта и пульта: часы, дни, сотрудники, свои таблицы */
  report?(db: Db, f: ReportFilter, b: ReportBuilder, ctx: SliceContext): Promise<void>;
  /** Что за период показать рядом с отчётом (брони клуба); только при включённых модулях */
  period?: { modules: ModuleKey[]; empty: Record<string, unknown>; load(db: Db, f: ReportFilter): Promise<Record<string, unknown>> };
  /** Шапка и пульт: живое состояние отрасли (занятые точки, ближайшие брони); только при включённых модулях */
  summary?: { modules: ModuleKey[]; empty: Record<string, unknown>; load(db: Db): Promise<Record<string, unknown>> };
  /** Отметки «данные изменились» для кэша денег шапки: SQL-выражения, дающие число */
  stamps?: string[];
  /** Отчёт смены: свои срезы (по точкам, по сотрудникам) */
  shift?(db: Db, shiftId: number): Promise<Record<string, unknown>>;
  /** «Только что» на пульте: запросы событий с колонками (kind, at, place, client, minutes, amount, method, by) */
  activity?(ctx: ActivityContext): string[];
  /** Раскрытие строк отчёта: ?kind=<ключ> */
  details?: Record<string, (db: Db, f: ReportFilter, opts: DetailOpts) => Promise<DetailRow[]>>;
  /** Строки журнала оплат в раскрытии: свои присоединения и подпись строки */
  paymentRows?: PaymentRows;
}

/** source — выручка и есть оплаты этого вида в журнале; иначе — свои строки: откуда (с условием периода) и колонки */
type Earned =
  | { source: string }
  | {
      from(f: ReportFilter): string;
      at: string;
      /** До скидки, как revenue в numbers */
      amount: string;
      discount?: string;
      /** Кто принял — для среза по сотрудникам */
      by?: string;
    };

/** Оплаты одного вида: source в журнале (+ условие) → строка кассы */
export interface PaymentLine {
  source: string;
  /** Дополнительное условие по p (SQL) */
  when?: string;
  /** Строка кассы в отчёте: sessions, rooms, prepaid … */
  channel: string;
  /** Ключ раскрытия ?source=, если отличается от source */
  detailKey?: string;
  /** Возвраты остаются в этой строке (переплата за обучение), а не уходят в общие «Возвраты» */
  refundsInside?: boolean;
}

/**
 * Продажи бара, положенные в чек отрасли. Стол клуба: считаются при закрытии сессии и в её смену, это часть
 * чека сессии (не отдельный чек). Номер гостиницы: товары уже в сумме проживания — в выручку бара не идут.
 */
interface SaleLine {
  /** sales.ref_type */
  type: string;
  /** LEFT JOIN по s.ref_id — только для своих продаж (s.ref_type = type) */
  join?: string;
  /** SQL: когда продажа считается (по присоединённой таблице); NULL — когда пробита */
  at?: string;
  /** SQL: в какую смену продажа считается; NULL — в смену продажи */
  shift?: string;
  /** SQL: где продажа (стол «PS 1») — в раскрытии строки бара */
  label?: string;
  /** Продажа — часть чека отрасли: в счёт чеков не идёт отдельно, в срезах «отдельные продажи» не показывается */
  inCheck?: boolean;
  /** Товары уже в выручке отрасли (сумма проживания): в выручку бара не входят */
  included?: boolean;
}

interface NumbersContext {
  /** Сумма оплат журнала по source за период (с возвратами со знаком минус) */
  paid(source: string): number;
}

interface PartNumbers {
  /** Поля части — в цифры отчёта как есть */
  fields: Record<string, number>;
  /** В валовую выручку (до скидок) */
  revenue: number;
  discounts: number;
  cogs: number;
  /** Чеки для среднего чека */
  checks: number;
  /** Деньги мимо журнала оплат (касса приложения ПК-зала) */
  direct?: { channel: string; cash: number; card: number };
}

interface SliceContext {
  w: Where;
  /** Параметры фильтра: смена — [$1], период — [$1, $2] */
  p2: unknown[];
  /** Параметры с часовым поясом бизнеса последним */
  withTz: unknown[];
  tzIdx: number;
  /** Пульт: только итоги, часы и топ */
  brief: boolean;
  /** Цифры отчёта (ядро + части) — для KPI отрасли */
  numbers: Record<string, number>;
}

/** Куда части складывают срезы отчёта */
export interface ReportBuilder {
  /** Час: { hour, revenue, …поля частей } */
  hour(h: number): Record<string, number>;
  /** День «ГГГГ-ММ-ДД»: revenue — выручка отраслей за день, discounts — их скидки */
  day(d: string): Record<string, number | string>;
  /** Сотрудник: revenue и discounts общие, свои поля частей */
  employee(uid: number, name: string): Record<string, number | string>;
  /** Чеки сотрудника — для его среднего чека */
  checks(uid: number, n: number): void;
  /** Поля, которые есть у каждого часа, дня и сотрудника (нулём, если пусто) */
  keys(where: 'hour' | 'day' | 'employee', keys: string[]): void;
  kpi: Record<string, number>;
  directions: Record<string, unknown>;
  /** Свои таблицы отчёта верхнего уровня (byStation, discountReasons …) */
  top: Record<string, unknown>;
}

interface ActivityContext {
  on(m: ModuleKey): boolean;
  can(p: Permission): boolean;
  /** Имя сотрудника из users u */
  who: string;
  /** SQL: начало окна событий */
  since: string;
  tz: string;
}

export interface DetailOpts {
  method?: string;
  source?: string;
  category?: string;
  zone?: string;
}

export interface DetailRow {
  id: number;
  at: Date;
  amount: number;
  title: string;
  subtitle: string;
  [k: string]: unknown;
}

interface PaymentRows {
  /** LEFT JOIN … по p (алиасы — со своим префиксом) */
  joins: string;
  /** Колонки для select (с алиасами) */
  select: string;
  /** SQL-выражение имени клиента, если оплата — от клиента отрасли */
  customer?: string;
  /** Подпись строки, если оплата — этой отрасли; иначе null */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- строка оплаты из базы: колонки разных отраслей
  title(r: Record<string, any>): string | null;
}

const parts: ReportPart[] = [];

/** Подключить часть отчёта (вызывает src/modules.ts при старте) */
export function registerReportPart(part: ReportPart) {
  if (parts.some((p) => p.module === part.module)) throw new Error(`Часть отчёта «${part.module}» подключена дважды`);
  parts.push(part);
}

export function reportParts(): readonly ReportPart[] {
  return parts;
}

/** Все строки кассы оплат отраслей (без повторов source + условие) */
export function paymentLines(): PaymentLine[] {
  const seen = new Set<string>();
  const lines: PaymentLine[] = [];
  for (const l of parts.flatMap((p) => p.payments ?? [])) {
    const k = `${l.source}|${l.when ?? ''}`;
    if (seen.has(k)) continue;
    seen.add(k);
    lines.push(l);
  }
  return lines;
}

/** Строки кассы, которые есть у каждого отчёта (нулём): строки оплат отраслей и денег мимо журнала */
export function partChannels(): string[] {
  return [...new Set(paymentLines().map((l) => l.channel).concat(parts.flatMap((p) => p.directChannel ?? [])))];
}

/* ---------- Продажи бара в чеках отраслей: SQL для отчётов (алиас продажи — по умолчанию s) ---------- */

const saleLines = () => parts.flatMap((p) => (p.sales ? [p.sales] : []));
const typeList = (list: SaleLine[]) => list.map((l) => `'${l.type}'`).join(', ');

/** Присоединения частей к продажам */
export function salesJoins(): string {
  return saleLines()
    .flatMap((l) => (l.join ? [l.join] : []))
    .join('\n');
}

/** Когда продажа считается: закрытие сессии для стола клуба, иначе — когда пробита */
export function saleAt(a = 's'): string {
  const at = saleLines().flatMap((l) => (l.at ? [l.at] : []));
  return at.length ? `COALESCE(${at.join(', ')}, ${a}.created_at)` : `${a}.created_at`;
}

/** В какую смену продажа считается */
export function saleShift(a = 's'): string {
  const sh = saleLines().flatMap((l) => (l.shift ? [l.shift] : []));
  return sh.length ? `COALESCE(${sh.join(', ')}, ${a}.shift_id)` : `${a}.shift_id`;
}

/** Где продажа (стол) — NULL, если на кассе */
export function saleLabel(): string {
  const lb = saleLines().filter((l) => l.label);
  return lb.length ? `CASE s.ref_type ${lb.map((l) => `WHEN '${l.type}' THEN ${l.label}`).join(' ')} END` : 'NULL::text';
}

/** Продажа идёт в выручку бара (товары номера гостиницы — уже в проживании) */
export function saleInBar(a = 's'): string {
  const inc = saleLines().filter((l) => l.included);
  return inc.length ? `(${a}.ref_type IS NULL OR ${a}.ref_type NOT IN (${typeList(inc)}))` : 'TRUE';
}

/** Отдельный чек бара: не часть чека отрасли (стол клуба) */
export function saleOwnCheck(a = 's'): string {
  const own = saleLines().filter((l) => l.inCheck);
  return own.length ? `(${a}.ref_type IS NULL OR ${a}.ref_type NOT IN (${typeList(own)}))` : 'TRUE';
}

/** Отдельная продажа на кассе: и не в чеке отрасли, и не в выручке отрасли */
export function saleStandalone(a = 's'): string {
  return `${saleOwnCheck(a)} AND ${saleInBar(a)}`;
}
