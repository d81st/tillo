import type { z } from 'zod';
import { HttpError } from '../../middleware/errors.js';
import { isManager, type AuthUser } from '../../middleware/auth.js';
import { pool, query } from '../../db/pool.js';
import { audit } from '../lib/audit.js';
import { num, withTx, type Db } from '../lib/db.js';
import type { ModuleKey } from '../lib/modules.js';
import { DEBTS_WITH_DUE, registerLendGuard } from '../lib/credit.js';
import { getSettings } from '../lib/settings.js';
import { config } from '../../config.js';
import { DEFAULT_LEVELS, DEFAULT_PRESETS, getTrustConfig, levelOf } from './trust.config.js';
import { activeRules, activeSources } from './trust.sources.js';
import type { TrustConfig } from './trust.types.js';
import type { trustAdjustSchema, trustConfigSchema } from './trust.schema.js';
import './trust.core.sources.js';

export interface TrustPart {
  key: string;
  label: string;
  unit: string;
  module?: ModuleKey;
  count: number;
  weight: number;
  points: number;
}

export interface TrustScore {
  points: number;
  manual: number;
  parts: TrustPart[];
}

/** Вес условия: свой у бизнеса или по умолчанию */
const weightOf = (cfg: TrustConfig, key: string, dflt: number) => (key in cfg.weights ? cfg.weights[key] : dflt);

/** Баллы клиентов: по истории (части модулей) плюс ручные поправки. Один запрос на часть для всех клиентов сразу */
export async function computeTrust(db: Db, customerIds: number[], modules: readonly ModuleKey[], cfg: TrustConfig): Promise<Map<number, TrustScore>> {
  const out = new Map<number, TrustScore>();
  if (!customerIds.length) return out;
  const srcs = activeSources(modules);
  const [counted, manual] = await Promise.all([
    Promise.all(srcs.map((s) => s.count(db, customerIds, cfg))),
    db.query<{ customer_id: number; total: string }>(
      'SELECT customer_id, COALESCE(SUM(delta), 0) AS total FROM trust_entries WHERE customer_id = ANY($1::int[]) GROUP BY customer_id',
      [customerIds],
    ),
  ]);
  const manualBy = new Map(manual.rows.map((r) => [r.customer_id, num(r.total)]));
  for (const id of customerIds) {
    const parts: TrustPart[] = [];
    srcs.forEach((s, i) => {
      const mine = counted[i].get(id) ?? {};
      for (const r of s.rules) {
        const count = mine[r.key] ?? 0;
        const weight = weightOf(cfg, r.key, r.weight);
        parts.push({ key: r.key, label: r.label, unit: r.unit, module: s.module, count, weight, points: count * weight });
      }
    });
    const m = manualBy.get(id) ?? 0;
    out.set(id, { points: parts.reduce((a, p) => a + p.points, 0) + m, manual: m, parts });
  }
  return out;
}

const fmtPts = (n: number) => `${n.toLocaleString('ru-RU')}`;

/** Карточка клиента: уровень, баллы, из чего сложились, последние поправки */
export async function customerTrust(customerId: number, user: AuthUser) {
  const c = await query<{ name: string }>('SELECT name FROM customers WHERE id = $1', [customerId]);
  if (!c.rows[0]) throw new HttpError(404, 'Клиент не найден');
  const cfg = await getTrustConfig(pool);
  // Программа выключена — карточка ничего не показывает, баллы не считаем (лишние запросы на каждое открытие карточки)
  if (!cfg.on) {
    return { on: false, points: 0, manual: 0, level: cfg.levels[0].name, levelIndex: 0, levels: cfg.levels, nextLevel: null, toNext: null, debtMin: cfg.debtMin, debtOpen: true, parts: [], presets: cfg.presets, entries: [] };
  }
  const [scores, entries] = await Promise.all([
    computeTrust(pool, [customerId], user.modules, cfg),
    query<{ id: number; delta: number; reason: string; created_at: Date; user_name: string | null }>(
      `SELECT e.id, e.delta, e.reason, e.created_at, COALESCE(NULLIF(u.full_name, ''), u.username) AS user_name
       FROM trust_entries e LEFT JOIN users u ON u.id = e.created_by
       WHERE e.customer_id = $1 ORDER BY e.created_at DESC, e.id DESC LIMIT 30`,
      [customerId],
    ),
  ]);
  const sc = scores.get(customerId)!;
  const lv = levelOf(cfg, sc.points);
  return {
    on: cfg.on,
    points: sc.points,
    manual: sc.manual,
    level: lv.level.name,
    levelIndex: lv.index,
    levels: cfg.levels,
    nextLevel: lv.next?.name ?? null,
    toNext: lv.toNext,
    debtMin: cfg.debtMin,
    debtOpen: sc.points >= cfg.debtMin,
    parts: sc.parts.filter((p) => p.count !== 0 || p.weight !== 0),
    presets: cfg.presets,
    entries: entries.rows.map((e) => ({ id: e.id, delta: e.delta, reason: e.reason, createdAt: e.created_at, by: e.user_name })),
  };
}

/**
 * Сводка по всем клиентам: сколько баллов у кого и кто окажется ниже порога. Работает и при выключенной программе —
 * чтобы посмотреть на цифры до включения. Клиентов с долгом — наверх: им порог важнее всего.
 */
export async function trustOverview(user: AuthUser) {
  const cfg = await getTrustConfig(pool);
  const customers = await query<{ id: number; name: string; phone: string | null }>(
    `SELECT id, name, phone FROM customers WHERE is_active ORDER BY id LIMIT 5000`,
  );
  const ids = customers.rows.map((c) => c.id);
  const s = await getSettings(pool);
  const [scores, debts] = await Promise.all([
    computeTrust(pool, ids, user.modules, cfg),
    ids.length
      ? query<{ customer_id: number; debt: string }>(
          `SELECT x.customer_id, SUM(GREATEST(x.remaining, 0)) AS debt FROM (${DEBTS_WITH_DUE}) x
           WHERE x.customer_id = ANY($3::int[]) GROUP BY x.customer_id HAVING SUM(GREATEST(x.remaining, 0)) > 0`,
          [config.businessTimezone, s.debtTermDays, ids],
        )
      : Promise.resolve({ rows: [] as Array<{ customer_id: number; debt: string }> }),
  ]);
  const debtBy = new Map(debts.rows.map((r) => [r.customer_id, num(r.debt)]));
  const rows = customers.rows.map((c) => {
    const points = scores.get(c.id)?.points ?? 0;
    const lv = levelOf(cfg, points);
    return { id: c.id, name: c.name, phone: c.phone, points, level: lv.level.name, levelIndex: lv.index, debtOpen: points >= cfg.debtMin, debt: debtBy.get(c.id) ?? 0 };
  });
  rows.sort((a, b) => Number(b.debt > 0) - Number(a.debt > 0) || b.points - a.points || a.name.localeCompare(b.name, 'ru'));
  const byLevel = cfg.levels.map((l, i) => ({ name: l.name, count: rows.filter((r) => r.levelIndex === i).length }));
  return {
    on: cfg.on,
    debtMin: cfg.debtMin,
    total: rows.length,
    below: rows.filter((r) => !r.debtOpen).length,
    debtorsBelow: rows.filter((r) => !r.debtOpen && r.debt > 0).length,
    byLevel,
    rows,
  };
}

/** Ручная поправка: подарок за друга, отзыв, штраф. Записывается навсегда, исправляется обратной поправкой */
export async function adjustTrust(customerId: number, d: z.infer<typeof trustAdjustSchema>, user: AuthUser) {
  await withTx(async (client) => {
    const c = await client.query('SELECT 1 FROM customers WHERE id = $1', [customerId]);
    if (!c.rowCount) throw new HttpError(404, 'Клиент не найден');
    await client.query('INSERT INTO trust_entries (customer_id, delta, reason, created_by) VALUES ($1, $2, $3, $4)', [customerId, d.delta, d.reason, user.id]);
    await audit(client, user.id, 'trust.adjust', 'customer', customerId, null, { delta: d.delta }, d.reason);
  });
  return customerTrust(customerId, user);
}

/** Настройки для экрана: значения, условия включённых модулей с весами по умолчанию */
export async function trustSettings(user: AuthUser) {
  const cfg = await getTrustConfig(pool);
  return {
    ...cfg,
    rules: activeRules(user.modules).map((r) => ({ ...r, defaultWeight: r.weight, weight: weightOf(cfg, r.key, r.weight) })),
    defaults: { levels: DEFAULT_LEVELS, presets: DEFAULT_PRESETS },
  };
}

export async function saveTrustSettings(d: z.infer<typeof trustConfigSchema>, user: AuthUser) {
  const known = new Set(activeRules(user.modules).map((r) => r.key));
  // Веса хранятся только у известных условий и только если отличаются от умолчания
  const dflt = new Map(activeRules(user.modules).map((r) => [r.key, r.weight]));
  const weights = Object.fromEntries(Object.entries(d.weights).filter(([k, v]) => known.has(k) && v !== dflt.get(k)));
  const before = await getTrustConfig(pool);
  await query(
    `INSERT INTO trust_config (business_id, on_, debt_min, levels, presets, weights, long_session_min, offpeak_from, offpeak_to, updated_at)
     VALUES (app_business_id(), $1, $2, $3::jsonb, $4::jsonb, $5::jsonb, $6, $7, $8, now())
     ON CONFLICT (business_id) DO UPDATE SET on_ = EXCLUDED.on_, debt_min = EXCLUDED.debt_min, levels = EXCLUDED.levels,
       presets = EXCLUDED.presets, weights = EXCLUDED.weights, long_session_min = EXCLUDED.long_session_min,
       offpeak_from = EXCLUDED.offpeak_from, offpeak_to = EXCLUDED.offpeak_to, updated_at = now()`,
    [d.on, d.debtMin, JSON.stringify(d.levels), JSON.stringify(d.presets), JSON.stringify(weights), d.longSessionMin, d.offpeakFrom, d.offpeakTo],
  );
  await audit(pool, user.id, 'trust.config', 'business', user.businessId, { on: before.on, debtMin: before.debtMin }, { on: d.on, debtMin: d.debtMin });
  return trustSettings(user);
}

/**
 * Условие записи в долг: пока баллов меньше порога, долг закрыт. Кассиру — отказ; администратор и владелец могут
 * записать с причиной (она уходит в аудит), как и при превышении лимита. Выключено — ничего не проверяется.
 */
registerLendGuard(async (db, user, customerId, overrideReason) => {
  const cfg = await getTrustConfig(db);
  if (!cfg.on) return;
  const score = (await computeTrust(db, [customerId], user.modules, cfg)).get(customerId)!;
  if (score.points >= cfg.debtMin) return;
  const { rows } = await db.query<{ name: string }>('SELECT name FROM customers WHERE id = $1', [customerId]);
  const name = rows[0]?.name ?? 'Клиент';
  const left = cfg.debtMin - score.points;
  const msg = `У «${name}» ${fmtPts(score.points)} баллов доверия из ${fmtPts(cfg.debtMin)}: не хватает ${fmtPts(left)}, долг пока закрыт`;
  const reason = (overrideReason ?? '').trim();
  if (!isManager(user)) throw new HttpError(403, msg, 'DEBT_TRUST', 'debt');
  if (reason.length < 3) throw new HttpError(400, `${msg}. Укажите причину, чтобы всё равно записать долг`, 'DEBT_TRUST', 'overrideReason');
  await audit(db, user.id, 'debt.trust_override', 'customer', customerId, { points: score.points, debtMin: cfg.debtMin }, null, reason);
});
