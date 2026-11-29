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
  /** Строка кассы для денег мимо журнала (direct в numbers) — чтобы она была в отчёте и нулём */
  directChannel?: string;
  /** Деньги отрасли за период или смену */
  numbers?(db: Db, f: ReportFilter, ctx: NumbersContext): Promise<PartNumbers>;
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

export interface NumbersContext {
  /** Сумма оплат журнала по source за период (с возвратами со знаком минус) */
  paid(source: string): number;
}

export interface PartNumbers {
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

export interface SliceContext {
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

export interface ActivityContext {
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

export interface PaymentRows {
  /** LEFT JOIN … по p (алиасы — со своим префиксом) */
  joins: string;
  /** Колонки для select (с алиасами) */
  select: string;
  /** SQL-выражение имени клиента, если оплата — от клиента отрасли */
  customer?: string;
  /** Подпись строки, если оплата — этой отрасли; иначе null */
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

