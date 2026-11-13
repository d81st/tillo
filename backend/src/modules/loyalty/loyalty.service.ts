import { z } from 'zod';
import { asSystem, pool, query } from '../../db/pool.js';
import { groupShare } from '../../core/groups.js';
import { HttpError } from '../../middleware/errors.js';
import { withTx, num } from '../../core/db.js';
import { audit } from '../../core/audit.js';
import { adjustPoints, loyaltyBalance, loyaltyConfig, redeemLimit } from '../../core/loyalty.js';
import type { AuthUser } from '../../middleware/auth.js';
import type { adjustSchema, loyaltySettingsSchema } from './loyalty.schema.js';

/** Настройки программы и сколько баллов сейчас у клиентов на руках (обещано, но не потрачено) */
export async function loyaltySettings() {
  const g = await groupShare(pool, 'loyalty');
  // В группе с общими баллами «на руках» — баллы всей группы
  const [cfg, totals] = await Promise.all([
    loyaltyConfig(pool),
    query<{ points: string; customers: number }>(
      g
        ? 'SELECT COALESCE(SUM(points), 0)::bigint AS points, COUNT(*) FILTER (WHERE points > 0)::int AS customers FROM loyalty_group_accounts WHERE group_id = $1'
        : 'SELECT COALESCE(SUM(points), 0)::bigint AS points, COUNT(*) FILTER (WHERE points > 0)::int AS customers FROM loyalty_accounts',
      g ? [g] : [],
    ),
  ]);
  return { ...cfg, outstanding: num(totals.rows[0].points), customers: totals.rows[0].customers };
}

export async function saveLoyaltySettings(d: z.infer<typeof loyaltySettingsSchema>, user: AuthUser) {
  const pct = Math.round(d.earnPct * 10) / 10;
  const g = await groupShare(pool, 'loyalty');
  if (g) {
    // Правила общих баллов — одни на группу: меняет владелец
    if (user.role !== 'owner') throw new HttpError(403, 'Баллы общие в группе бизнесов — правила меняет владелец', 'FORBIDDEN');
    await asSystem(() => query('UPDATE business_groups SET loyalty_on = $2, earn_pct = $3, max_redeem_pct = $4, updated_at = now() WHERE id = $1', [g, d.on, pct, d.maxRedeemPct]));
    await audit(pool, user.id, 'loyalty.settings', 'business_group', g, null, { on: d.on, earnPct: pct, maxRedeemPct: d.maxRedeemPct });
    return loyaltySettings();
  }
  await query(
    `INSERT INTO foundation_config (business_id, loyalty_on, earn_pct, max_redeem_pct) VALUES (app_business_id(), $1, $2, $3)
     ON CONFLICT (business_id) DO UPDATE SET loyalty_on = EXCLUDED.loyalty_on, earn_pct = EXCLUDED.earn_pct, max_redeem_pct = EXCLUDED.max_redeem_pct`,
    [d.on, pct, d.maxRedeemPct],
  );
  await audit(pool, user.id, 'loyalty.settings', 'business', user.businessId, null, { on: d.on, earnPct: pct, maxRedeemPct: d.maxRedeemPct });
  return loyaltySettings();
}

/** Карточка клиента и окно оплаты: баланс, сколько можно списать с суммы, последние движения */
export async function customerLoyalty(customerId: number, base: number | null) {
  const c = await query<{ name: string }>('SELECT name FROM customers WHERE id = $1', [customerId]);
  if (!c.rows[0]) throw new HttpError(404, 'Клиент не найден');
  const [cfg, balance, entries] = await Promise.all([
    loyaltyConfig(pool),
    loyaltyBalance(pool, customerId),
    query<{ id: number; delta: string; reason: string; kind: string; created_at: Date; user_name: string | null }>(
      `SELECT e.id, e.delta, e.reason, e.kind, e.created_at, COALESCE(NULLIF(u.full_name, ''), u.username) AS user_name
       FROM loyalty_entries e LEFT JOIN users u ON u.id = e.created_by
       WHERE e.customer_id = $1 ORDER BY e.created_at DESC, e.id DESC LIMIT 30`,
      [customerId],
    ),
  ]);
  return {
    on: cfg.on,
    earnPct: cfg.earnPct,
    maxRedeemPct: cfg.maxRedeemPct,
    balance,
    canRedeem: base !== null ? redeemLimit(cfg, balance, base) : null,
    entries: entries.rows.map((e) => ({ id: e.id, delta: num(e.delta), reason: e.reason, kind: e.kind, createdAt: e.created_at, by: e.user_name })),
  };
}

export async function adjustCustomer(customerId: number, d: z.infer<typeof adjustSchema>, user: AuthUser) {
  await withTx(async (client) => {
    const c = await client.query('SELECT 1 FROM customers WHERE id = $1', [customerId]);
    if (!c.rowCount) throw new HttpError(404, 'Клиент не найден');
    const after = await adjustPoints(client, { customerId, delta: d.delta, reason: d.reason, userId: user.id });
    await audit(client, user.id, 'loyalty.adjust', 'customer', customerId, null, { delta: d.delta, balance: after }, d.reason);
  });
  return customerLoyalty(customerId, null);
}
