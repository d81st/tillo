import { Router } from 'express';
import { query } from '../../db/pool.js';
import { authRequired, can } from '../../middleware/auth.js';
import { asyncHandler } from '../../middleware/errors.js';
import { config } from '../../config.js';
import { todayInClubTz } from '../../lib/clock.js';
import type { ModuleKey } from '../../lib/modules.js';

/**
 * Быстрый поиск из шапки (Ctrl+K): клиенты, точки, сессия по номеру, товары.
 * Только чтение, только свой клуб (RLS), только включённые модули и то, что сотруднику и так видно в разделах.
 */
export const searchRouter = Router();
searchRouter.use(authRequired);

const MAX_Q = 60;
const PER_GROUP = 6;

/** Символы шаблона LIKE из ввода — буквально, а не как «любой символ» */
export function likeEscape(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

searchRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const raw = typeof req.query.q === 'string' ? req.query.q : '';
    const q = raw.trim().slice(0, MAX_Q);
    const empty = { customers: [], stations: [], sessions: [], products: [] };
    if (q.length < 2 && !/^#?\d+$/.test(q)) {
      res.json(empty);
      return;
    }
    const u = req.user!;
    const on = (m: ModuleKey) => u.modules.includes(m);
    const like = `%${likeEscape(q.toLowerCase())}%`;
    const digits = q.replace(/\D/g, '');
    const idMatch = /^#?(\d{1,9})$/.exec(q);
    const showDebt = on('debts') && (can(u, 'debts.manage') || can(u, 'reports.view'));

    const customers = query(
      `SELECT c.id, c.name, c.phone,
              ${showDebt ? `COALESCE((SELECT SUM(l.amount) FROM debt_ledger l WHERE l.customer_id = c.id), 0)` : '0'} AS debt
       FROM customers c
       WHERE c.is_active AND (LOWER(c.name) LIKE $1 ESCAPE '\\' ${digits.length >= 3 ? `OR c.phone LIKE $2 ESCAPE '\\'` : ''})
       ORDER BY c.name
       LIMIT ${PER_GROUP}`,
      digits.length >= 3 ? [like, `%${likeEscape(digits)}%`] : [like],
    );
    const stations = on('stations')
      ? query(
          `SELECT s.id, s.name, s.zone, EXISTS (SELECT 1 FROM sessions a WHERE a.station_id = s.id AND a.status = 'active') AS busy
           FROM stations s
           WHERE s.is_active AND (LOWER(s.name) LIKE $1 ESCAPE '\\' OR LOWER(s.zone) LIKE $1 ESCAPE '\\')
           ORDER BY s.sort_order, s.id
           LIMIT ${PER_GROUP}`,
          [like],
        )
      : null;
    // Сессия по номеру: без права на отчёты — как в истории, только сегодняшние и идущие
    const sessions =
      on('stations') && idMatch
        ? query(
            `SELECT se.id, se.status, se.started_at, se.total_due, st.name AS station_name,
                    COALESCE(NULLIF(se.customer_name, ''), c.name) AS customer_name
             FROM sessions se JOIN stations st ON st.id = se.station_id
             LEFT JOIN customers c ON c.id = se.customer_id
             WHERE se.id = $1
               ${can(u, 'reports.view') ? '' : `AND (se.status = 'active' OR (se.started_at AT TIME ZONE $2)::date = $3::date)`}`,
            can(u, 'reports.view') ? [Number(idMatch[1])] : [Number(idMatch[1]), config.clubTimezone, todayInClubTz()],
          )
        : null;
    const products = on('bar')
      ? query(
          `SELECT p.id, p.name, p.price, p.track_stock, p.stock_qty
           FROM products p
           WHERE p.is_active AND LOWER(p.name) LIKE $1 ESCAPE '\\'
           ORDER BY p.name
           LIMIT ${PER_GROUP}`,
          [like],
        )
      : null;

    const [c, s, se, p] = await Promise.all([customers, stations, sessions, products]);
    res.json({
      customers: c.rows.map((r) => ({ id: r.id, name: r.name, phone: r.phone ?? '', debt: Math.max(0, Number(r.debt) || 0) })),
      stations: (s?.rows ?? []).map((r) => ({ id: r.id, name: r.name, zone: r.zone ?? '', busy: !!r.busy })),
      sessions: (se?.rows ?? []).map((r) => ({
        id: r.id,
        status: r.status,
        startedAt: r.started_at,
        stationName: r.station_name,
        customerName: r.customer_name ?? null,
        total: r.total_due === null ? null : Number(r.total_due),
      })),
      products: (p?.rows ?? []).map((r) => ({ id: r.id, name: r.name, price: Number(r.price), stock: r.track_stock ? Number(r.stock_qty) : null })),
    });
  }),
);
