import { pool, query } from '../../db/pool.js';
import { num } from '../../core/lib/db.js';
import { todayInBusinessTz } from '../../core/lib/clock.js';
import { businessDayRange } from '../../core/lib/period.js';
import type { AuthUser } from '../../middleware/auth.js';

/* ============================== Заработок мастеров ============================== */

export async function masterEarnings(user: AuthUser, all: boolean, from: string | null, to: string | null) {
  const params: unknown[] = [];
  const p = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  const cond: string[] = [`v.status = 'done'`];
  // Период — дни клуба включительно (как в отчётах); без периода — сегодня
  const range = await businessDayRange(pool, from ?? todayInBusinessTz(), to ?? from ?? todayInBusinessTz());
  cond.push(`v.finished_at >= ${p(range.from)} AND v.finished_at < ${p(range.to)}`);
  if (!all) cond.push(`v.master_id = ${p(user.id)}`);
  const { rows } = await query(
    `SELECT v.master_id, COALESCE(NULLIF(m.full_name, ''), m.username) AS name,
            COUNT(*)::int AS visits, COALESCE(SUM(v.services_amount), 0)::bigint AS services,
            COALESCE(SUM(v.products_amount), 0)::bigint AS products,
            COALESCE(SUM(v.commission_amount), 0)::bigint AS commission
     FROM visits v LEFT JOIN users m ON m.id = v.master_id
     WHERE ${cond.join(' AND ')}
     GROUP BY v.master_id, m.full_name, m.username ORDER BY commission DESC`,
    params,
  );
  return (
    rows.map((r) => ({
      masterId: r.master_id,
      name: r.name,
      visits: r.visits,
      services: num(r.services),
      products: num(r.products),
      commission: num(r.commission),
    }))
  );
}
