import { Router } from 'express';
import { pool, query } from '../../db/pool.js';
import { asyncHandler } from '../../middleware/errors.js';
import { MAX_SEARCH, likeContains } from '../../lib/like.js';
import { requirePerm } from '../../middleware/auth.js';
import { num } from '../../lib/db.js';
import { outstandingDebts } from '../reports/service.js';
import { DEBT_ROWS } from './sql.js';

export const debtorsRouter = Router();

// Должники: по клиентам, с KPI
debtorsRouter.get(
  '/debtors',
  requirePerm('debts.manage', 'reports.view'),
  asyncHandler(async (req, res) => {
    const status = req.query.status === 'closed' ? 'closed' : 'active';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const sort = typeof req.query.sort === 'string' ? req.query.sort : 'amount';
    const params: unknown[] = [];
    let search = '';
    if (q) {
      params.push(likeContains(q));
      const digits = q.slice(0, MAX_SEARCH).replace(/\D/g, '');
      search = `AND (LOWER(c.name) LIKE $1 ESCAPE '\\'${digits.length >= 3 ? ` OR c.phone LIKE $2` : ''})`;
      if (digits.length >= 3) params.push(`%${digits}%`);
    }
    const order =
      sort === 'age' ? 'oldest_at ASC' : sort === 'recent' ? 'last_at DESC' : sort === 'name' ? 'c.name ASC' : 'remaining DESC';
    const { rows } = await query(
      `SELECT c.id, c.name, c.phone,
              SUM(x.amount)::bigint AS amount, SUM(x.paid)::bigint AS paid,
              SUM(x.written_off)::bigint AS written_off, SUM(x.remaining)::bigint AS remaining,
              COUNT(*)::int AS debts_count,
              MIN(x.created_at) FILTER (WHERE x.remaining > 0) AS oldest_at,
              MAX(x.created_at) AS last_at,
              MIN(x.due_date) FILTER (WHERE x.remaining > 0) AS due_date,
              (ARRAY_AGG(COALESCE(NULLIF(u.full_name, ''), u.username) ORDER BY x.created_at DESC))[1] AS created_by,
              (SELECT COUNT(*)::int FROM payments p JOIN debts d2 ON d2.id = p.debt_id
                WHERE d2.customer_id = c.id AND p.voided_at IS NULL AND p.review_status IN ('pending', 'disputed')) AS unapproved
       FROM (${DEBT_ROWS}) x
       JOIN customers c ON c.id = x.customer_id
       LEFT JOIN users u ON u.id = x.created_by
       WHERE TRUE ${search}
       GROUP BY c.id, c.name, c.phone
       HAVING ${status === 'active' ? 'SUM(x.remaining) > 0' : 'SUM(x.remaining) <= 0'}
       ORDER BY ${order}
       LIMIT 300`,
      params,
    );
    const outstanding = await outstandingDebts(pool);
    const list = rows.map((r) => ({
      customerId: r.id,
      name: r.name,
      phone: r.phone,
      amount: num(r.amount),
      paid: num(r.paid),
      writtenOff: num(r.written_off),
      remaining: Math.max(0, num(r.remaining)),
      debtsCount: r.debts_count,
      oldestAt: r.oldest_at,
      lastAt: r.last_at,
      dueDate: r.due_date,
      createdBy: r.created_by,
      unapproved: r.unapproved,
    }));
    res.json({
      kpi: {
        activeTotal: outstanding.total,
        debtorsCount: outstanding.customers,
        avgDebt: outstanding.customers > 0 ? Math.round(outstanding.total / outstanding.customers) : 0,
      },
      rows: list,
    });
  }),
);
