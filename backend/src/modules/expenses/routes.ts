import { Router } from 'express';
import { requireModule } from '../../lib/modules.js';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { audit } from '../../lib/audit.js';
import { num } from '../../lib/db.js';
import { getOpenShift } from '../../lib/shift.js';
import { clubDayRange } from '../../lib/period.js';
import { todayInClubTz } from '../../lib/clock.js';

export const expensesRouter = Router();
expensesRouter.use(authRequired, requireModule('expenses'));

export const EXPENSE_CATEGORIES = ['purchase', 'salary', 'rent', 'utilities', 'other'] as const;

// Расходы за период: итог и разбивка по категориям и методам
expensesRouter.get(
  '/',
  requirePerm('expenses.manage', 'reports.view'),
  asyncHandler(async (req, res) => {
    const q = req.query;
    const params: unknown[] = [];
    const p = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    const conds = ['e.deleted_at IS NULL'];
    if (q.shiftId) {
      conds.push(`e.shift_id = ${p(Number(q.shiftId))}`);
    } else {
      const from = typeof q.from === 'string' ? q.from : todayInClubTz();
      const to = typeof q.to === 'string' ? q.to : from;
      const r = await clubDayRange(pool, from, to);
      conds.push(`e.created_at >= ${p(r.from)} AND e.created_at < ${p(r.to)}`);
    }
    if (typeof q.category === 'string' && q.category) conds.push(`e.category = ${p(q.category)}`);
    if (typeof q.method === 'string' && q.method) conds.push(`e.payment_method = ${p(q.method)}`);
    const where = conds.join(' AND ');
    const [rows, byCat] = await Promise.all([
      query(
        `SELECT e.id, e.amount, e.category, e.payment_method, e.comment, e.created_at, e.shift_id,
                COALESCE(NULLIF(u.full_name, ''), u.username) AS created_by
         FROM expenses e LEFT JOIN users u ON u.id = e.created_by
         WHERE ${where} ORDER BY e.created_at DESC LIMIT 500`,
        params,
      ),
      query(
        `SELECT e.category, e.payment_method, COALESCE(SUM(e.amount), 0)::bigint AS total
         FROM expenses e WHERE ${where} GROUP BY 1, 2`,
        params,
      ),
    ]);
    const byCategory: Record<string, number> = {};
    let cash = 0;
    let card = 0;
    for (const r of byCat.rows) {
      byCategory[r.category] = (byCategory[r.category] ?? 0) + num(r.total);
      if (r.payment_method === 'cash') cash += num(r.total);
      else card += num(r.total);
    }
    res.json({
      rows: rows.rows.map((r) => ({
        id: r.id,
        amount: num(r.amount),
        category: r.category,
        paymentMethod: r.payment_method,
        comment: r.comment,
        createdAt: r.created_at,
        shiftId: r.shift_id,
        createdBy: r.created_by,
      })),
      total: cash + card,
      cash,
      card,
      byCategory: Object.entries(byCategory)
        .map(([category, total]) => ({ category, total }))
        .sort((a, b) => b.total - a.total),
    });
  }),
);

expensesRouter.post(
  '/',
  requirePerm('expenses.manage'),
  asyncHandler(async (req, res) => {
    const b = parseBody(
      z.object({
        amount: z.number().int().positive('Сумма должна быть больше нуля'),
        category: z.enum(EXPENSE_CATEGORIES),
        paymentMethod: z.enum(['cash', 'card'], { errorMap: () => ({ message: 'Выберите способ оплаты' }) }),
        comment: z.string().trim().max(300).optional().default(''),
      }),
      req.body,
    );
    // Привязка к открытой смене — для сверки кассы (без смены расход идёт только в отчёты)
    const shift = await getOpenShift(pool);
    const { rows } = await query<{ id: number }>(
      `INSERT INTO expenses (amount, category, payment_method, comment, shift_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [b.amount, b.category, b.paymentMethod, b.comment, shift?.id ?? null, req.user!.id],
    );
    await audit(pool, req.user!.id, 'expense.create', 'expense', rows[0].id, null, b);
    res.status(201).json({ id: rows[0].id, shiftId: shift?.id ?? null });
  }),
);

expensesRouter.delete(
  '/:id(\\d+)',
  requirePerm('expenses.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const cur = await query(
      `SELECT e.amount, e.category, e.comment, sh.status AS shift_status
       FROM expenses e LEFT JOIN shifts sh ON sh.id = e.shift_id
       WHERE e.id = $1 AND e.deleted_at IS NULL`,
      [id],
    );
    if (!cur.rows[0]) throw new HttpError(404, 'Расход не найден');
    if (cur.rows[0].shift_status && cur.rows[0].shift_status !== 'open') {
      throw new HttpError(400, 'Расход уже вошёл в сданную смену');
    }
    await query('UPDATE expenses SET deleted_at = now(), deleted_by = $1 WHERE id = $2', [req.user!.id, id]);
    await audit(pool, req.user!.id, 'expense.delete', 'expense', id, cur.rows[0], null);
    res.json({ ok: true });
  }),
);
