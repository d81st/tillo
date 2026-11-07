import { Router } from 'express';
import { pool, query } from '../../db/pool.js';
import { asyncHandler } from '../../middleware/errors.js';
import { assertPerm, can } from '../../middleware/auth.js';
import { num } from '../../lib/db.js';
import { todayInClubTz } from '../../lib/clock.js';
import { clubDayRange } from '../../lib/period.js';
import { canAll } from './access.js';

export const earningsRouter = Router();

/* ============================== Заработок мастеров ============================== */

// Сколько мастер заработал: процент от оплаченных услуг за период. Мастер видит только себя
earningsRouter.get(
  '/earnings',
  asyncHandler(async (req, res) => {
    const user = req.user!;
    const all = can(user, 'reports.view') || canAll(user);
    if (!all) assertPerm(user, 'visits.own', 'Недостаточно прав для этого действия');
    const from = typeof req.query.from === 'string' ? req.query.from : null;
    const to = typeof req.query.to === 'string' ? req.query.to : null;
    const params: unknown[] = [];
    const p = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    const cond: string[] = [`v.status = 'done'`];
    // Период — дни клуба включительно (как в отчётах); без периода — сегодня
    const range = await clubDayRange(pool, from ?? todayInClubTz(), to ?? from ?? todayInClubTz());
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
    res.json(
      rows.map((r) => ({
        masterId: r.master_id,
        name: r.name,
        visits: r.visits,
        services: num(r.services),
        products: num(r.products),
        commission: num(r.commission),
      })),
    );
  }),
);
