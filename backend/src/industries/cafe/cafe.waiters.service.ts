import { pool, query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { withTx, num } from '../../core/lib/db.js';
import { audit } from '../../core/lib/audit.js';
import { requireOpenShift } from '../../core/lib/shift.js';
import { businessDayRange } from '../../core/lib/period.js';
import type { AuthUser } from '../../middleware/auth.js';

/**
 * Официанты: заказы, гости, выручка и средний чек за период; чаевые — заработано за период
 * и сколько заведение ещё должно (все чаевые минус выданные из кассы).
 */
export interface WaiterRow {
  userId: number;
  name: string;
  role: string;
  isActive: boolean;
  orders: number;
  guests: number;
  revenue: number;
  avgCheck: number;
  tips: number;
  tipsOwed: number;
  openOrders: number;
}

export async function waitersReport(from: string, to: string, onlyUserId: number | null) {
  const range = await businessDayRange(pool, from, to);
  const { rows } = await query(
    `WITH o AS (
       SELECT waiter_id AS uid, COUNT(*)::int AS n, COALESCE(SUM(guests), 0)::int AS guests, COALESCE(SUM(total), 0)::bigint AS revenue
       FROM cafe_orders WHERE status = 'paid' AND closed_at >= $1 AND closed_at < $2 GROUP BY waiter_id
     ), tip AS (
       SELECT co.waiter_id AS uid,
              COALESCE(SUM(p.amount) FILTER (WHERE p.created_at >= $1 AND p.created_at < $2), 0)::bigint AS period,
              COALESCE(SUM(p.amount), 0)::bigint AS total
       FROM payments p JOIN sales s ON s.id = p.sale_id JOIN cafe_orders co ON co.id = s.order_id
       WHERE p.source = 'tip' AND p.voided_at IS NULL GROUP BY co.waiter_id
     ), paid AS (
       SELECT tip_user_id AS uid, COALESCE(SUM(amount), 0)::bigint AS total FROM cash_movements WHERE tip_user_id IS NOT NULL GROUP BY tip_user_id
     ), open AS (
       SELECT waiter_id AS uid, COUNT(*)::int AS n FROM cafe_orders WHERE status = 'open' GROUP BY waiter_id
     )
     SELECT u.id, COALESCE(NULLIF(u.full_name, ''), u.username) AS name, u.role, u.is_active,
            COALESCE(o.n, 0) AS orders, COALESCE(o.guests, 0) AS guests, COALESCE(o.revenue, 0) AS revenue,
            COALESCE(tip.period, 0) AS tips, COALESCE(tip.total, 0) - COALESCE(paid.total, 0) AS owed, COALESCE(open.n, 0) AS open_orders
     FROM users u
     LEFT JOIN o ON o.uid = u.id LEFT JOIN tip ON tip.uid = u.id LEFT JOIN paid ON paid.uid = u.id LEFT JOIN open ON open.uid = u.id
     WHERE u.role <> 'superadmin' AND ($3::int IS NULL OR u.id = $3)
       AND (o.uid IS NOT NULL OR tip.uid IS NOT NULL OR open.uid IS NOT NULL OR (u.role = 'waiter' AND u.is_active)
            OR COALESCE(tip.total, 0) - COALESCE(paid.total, 0) <> 0)
     ORDER BY COALESCE(o.revenue, 0) DESC, name`,
    [range.from, range.to, onlyUserId],
  );
  const list: WaiterRow[] = rows.map((r) => ({
    userId: r.id,
    name: r.name,
    role: r.role,
    isActive: r.is_active,
    orders: r.orders,
    guests: r.guests,
    revenue: num(r.revenue),
    avgCheck: r.orders ? Math.round(num(r.revenue) / r.orders) : 0,
    tips: num(r.tips),
    tipsOwed: num(r.owed),
    openOrders: r.open_orders,
  }));
  const sum = (k: 'orders' | 'guests' | 'revenue' | 'tips' | 'tipsOwed') => list.reduce((s, x) => s + x[k], 0);
  return { from, to, rows: list, totals: { orders: sum('orders'), guests: sum('guests'), revenue: sum('revenue'), tips: sum('tips'), tipsOwed: sum('tipsOwed') } };
}

/** Выдать чаевые официанту наличными из кассы смены — изъятие, не расход: прибыль не меняется */
export async function payoutTips(userId: number, amount: number, actor: AuthUser) {
  await withTx(async (client) => {
    const shift = await requireOpenShift(client);
    if (!shift.id) throw new HttpError(409, 'Без смены касса не ведётся — выдайте чаевые и отметьте у себя', 'NO_SHIFT');
    const u = await client.query<{ name: string }>(`SELECT COALESCE(NULLIF(full_name, ''), username) AS name FROM users WHERE id = $1`, [userId]);
    if (!u.rows[0]) throw new HttpError(404, 'Сотрудник не найден');
    // Сколько должны — под замком смены: две выдачи одновременно не превысят остаток
    await client.query('SELECT id FROM shifts WHERE id = $1 FOR UPDATE', [shift.id]);
    const owed = await client.query<{ owed: string }>(
      `SELECT (SELECT COALESCE(SUM(p.amount), 0) FROM payments p JOIN sales s ON s.id = p.sale_id JOIN cafe_orders co ON co.id = s.order_id
               WHERE p.source = 'tip' AND p.voided_at IS NULL AND co.waiter_id = $1)
            - (SELECT COALESCE(SUM(amount), 0) FROM cash_movements WHERE tip_user_id = $1) AS owed`,
      [userId],
    );
    const left = num(owed.rows[0].owed);
    if (amount > left) throw new HttpError(400, `Чаевых к выдаче ${left.toLocaleString('ru-RU')} сум — больше выдать нельзя`, 'VALIDATION', 'amount');
    await client.query(`INSERT INTO cash_movements (shift_id, kind, amount, comment, created_by, tip_user_id) VALUES ($1, 'withdrawal', $2, $3, $4, $5)`, [
      shift.id,
      amount,
      `Чаевые: ${u.rows[0].name}`.slice(0, 200),
      actor.id,
      userId,
    ]);
    await audit(client, actor.id, 'cafe.tips_payout', 'user', userId, null, { amount, shiftId: shift.id });
  });
  return { ok: true };
}
