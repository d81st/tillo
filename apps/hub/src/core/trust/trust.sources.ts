import type { Db } from '../lib/db.js';
import type { ModuleKey } from '../lib/modules.js';
import { config } from '../../config.js';
import type { TrustConfig, TrustRule, TrustSource } from './trust.types.js';

const sources: TrustSource[] = [];

/** Подключить часть подсчёта (ядро — здесь, отрасли — в src/modules.ts) */
export function registerTrustSource(s: TrustSource): void {
  sources.push(s);
}

/** Части, которые действуют у бизнеса с этими модулями */
export function activeSources(modules: readonly ModuleKey[]): TrustSource[] {
  return sources.filter((s) => !s.module || modules.includes(s.module));
}

export function activeRules(modules: readonly ModuleKey[]): Array<TrustRule & { module?: ModuleKey }> {
  return activeSources(modules).flatMap((s) => s.rules.map((r) => ({ ...r, module: s.module })));
}

/** Час начала сессии в часовом поясе бизнеса попадает в «непиковые» (с from до to, to — не включая) */
export function offpeakSql(startedAt: string, cfg: TrustConfig, tzParam: string): string {
  const h = `EXTRACT(HOUR FROM (${startedAt} AT TIME ZONE ${tzParam}))`;
  return cfg.offpeakFrom < cfg.offpeakTo ? `(${h} >= ${cfg.offpeakFrom} AND ${h} < ${cfg.offpeakTo})` : `(${h} >= ${cfg.offpeakFrom} OR ${h} < ${cfg.offpeakTo})`;
}

/** Часовой пояс бизнеса для запросов частей (параметр запроса приводить к ::text) */
export const businessTz = () => config.businessTimezone;

/**
 * Помощник для частей отраслей: один запрос — по строке на клиента, колонки — ключи условий (все числа).
 * Первая колонка запроса — customer_id; $1 — список клиентов (int[]), дальше — `extra`, и каждый параметр
 * должен встречаться в запросе: иначе PostgreSQL не определит его тип.
 */
export async function countByCustomer(db: Db, sql: string, customerIds: number[], extra: unknown[] = []): Promise<Map<number, Record<string, number>>> {
  const out = new Map<number, Record<string, number>>();
  if (!customerIds.length) return out;
  const { rows } = await db.query(sql, [customerIds, ...extra]);
  for (const r of rows) {
    const { customer_id, ...rest } = r as Record<string, unknown>;
    out.set(Number(customer_id), Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, Number(v ?? 0)])));
  }
  return out;
}
