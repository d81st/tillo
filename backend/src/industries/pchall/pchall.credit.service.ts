import { pool, query } from '../../db/pool.js';
import { withTx } from '../../core/lib/db.js';
import { audit } from '../../core/lib/audit.js';
import { HttpError } from '../../middleware/errors.js';
import { computeTrust, getTrustConfig, levelOf } from '../../core/trust/index.js';
import type { ModuleKey } from '../../core/lib/modules.js';
import type { CreditLimitsInput } from './pchall.schema.js';

/**
 * Постоплата в ПК-зале по уровню доверия. Гость зала связан с клиентом сайта по телефону; уровень клиента даёт программа
 * баллов доверия (Настройки → «Клуб» → «Баллы доверия»). Владелец задаёт лимит долга для каждого уровня — касса зала получает
 * лимит каждого гостя и сама решает, сколько дать в долг при входе. Клиент в «стоп-листе» или «под наблюдением» долга не получает.
 */

export interface CreditView {
  /** Программа баллов доверия включена — без неё лимитов по уровням нет */
  trustOn: boolean;
  /** Лимиты заданы владельцем; false — постоплата по уровням выключена */
  configured: boolean;
  levels: Array<{ name: string; min: number; limit: number; suggested: number }>;
}

/** Рекомендуемые лимиты: двум верхним уровням (например, «Проверенный» и «VIP») — 50 000 и 150 000 сум, остальным — ничего */
export function suggestedLimit(levelIndex: number, levelsCount: number): number {
  if (levelIndex === levelsCount - 1 && levelsCount >= 3) return 150_000;
  if (levelIndex === levelsCount - 2 && levelsCount >= 3) return 50_000;
  return 0;
}

export async function getCredit(): Promise<CreditView> {
  const cfg = await getTrustConfig(pool);
  const r = await query<{ limits: Array<{ level: string; limit: number }> }>('SELECT limits FROM pc_credit_limits WHERE business_id = app_business_id()');
  const saved = r.rows[0]?.limits ?? null;
  return {
    trustOn: cfg.on,
    configured: saved !== null,
    levels: cfg.levels.map((l, i) => ({
      name: l.name,
      min: l.min,
      limit: saved?.find((x) => x.level.toLowerCase() === l.name.toLowerCase())?.limit ?? 0,
      suggested: suggestedLimit(i, cfg.levels.length),
    })),
  };
}

export async function saveCredit(d: CreditLimitsInput, userId: number): Promise<CreditView> {
  const cfg = await getTrustConfig(pool);
  const names = new Set(cfg.levels.map((l) => l.name.toLowerCase()));
  const unknown = d.limits.find((x) => !names.has(x.level.toLowerCase()));
  if (unknown) throw new HttpError(400, `Уровня «${unknown.level}» нет в настройках баллов доверия`);
  await withTx(async (client) => {
    await client.query(
      `INSERT INTO pc_credit_limits (limits, updated_by) VALUES ($1, $2)
       ON CONFLICT (business_id) DO UPDATE SET limits = EXCLUDED.limits, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [JSON.stringify(d.limits), userId],
    );
    await audit(client, userId, 'pchall.credit', 'pc_credit_limits', null, null, { limits: d.limits });
  });
  return getCredit();
}

/**
 * Для кассы зала: у кого из гостей есть лимит долга и по какому уровню. Гость связан с клиентом по телефону (или уже связан при
 * загрузке событий). Только действующие клиенты без стоп-листа и «наблюдения»; программа доверия выключена или лимиты не заданы — пусто.
 */
export async function appCredit(): Promise<{ guests: Array<{ extId: string; level: string; limit: number }> }> {
  const empty = { guests: [] };
  const [cfg, lim, mods] = await Promise.all([
    getTrustConfig(pool),
    query<{ limits: Array<{ level: string; limit: number }> }>('SELECT limits FROM pc_credit_limits WHERE business_id = app_business_id()'),
    query<{ modules: string[] }>('SELECT modules FROM business_settings WHERE business_id = app_business_id()'),
  ]);
  const limits = lim.rows[0]?.limits;
  if (!cfg.on || !limits || !limits.some((l) => l.limit > 0)) return empty;
  const { rows } = await query<{ ext_id: string; cid: number }>(
    `SELECT g.ext_id, c.id AS cid
     FROM pc_guests g
     JOIN customers c ON c.id = COALESCE(g.customer_id, (SELECT id FROM customers WHERE g.phone <> '' AND phone = g.phone ORDER BY id LIMIT 1))
     WHERE g.business_id = app_business_id() AND c.is_active AND c.trust_status IN ('reliable', 'normal')
     ORDER BY g.id LIMIT 5000`,
  );
  if (rows.length === 0) return empty;
  const scores = await computeTrust(pool, [...new Set(rows.map((r) => r.cid))], (mods.rows[0]?.modules ?? []) as ModuleKey[], cfg);
  const out: Array<{ extId: string; level: string; limit: number }> = [];
  for (const r of rows) {
    const level = levelOf(cfg, scores.get(r.cid)?.points ?? 0).level.name;
    const limit = limits.find((l) => l.level.toLowerCase() === level.toLowerCase())?.limit ?? 0;
    if (limit > 0) out.push({ extId: r.ext_id, level, limit });
  }
  return { guests: out };
}
