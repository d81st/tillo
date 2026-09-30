import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { audit } from '../../lib/audit.js';
import { withTx, num } from '../../lib/db.js';
import { getOpenShift, requireOpenShift } from '../../lib/shift.js';
import { customerRefSchema, resolveCustomer } from '../../lib/customers.js';
import { outstandingDebts } from '../reports/service.js';

export const debtsRouter = Router();
debtsRouter.use(authRequired);

/** Долги с оплатами и остатком — подзапрос по payments агрегируется до JOIN */
const DEBT_ROWS = `
  SELECT d.*, COALESCE(p.paid, 0) AS paid,
         d.amount - d.written_off - COALESCE(p.paid, 0) AS remaining
  FROM debts d
  LEFT JOIN (SELECT debt_id, SUM(amount) AS paid FROM payments
             WHERE voided_at IS NULL AND debt_id IS NOT NULL GROUP BY debt_id) p ON p.debt_id = d.id
  WHERE d.voided_at IS NULL`;

// Должники: по клиентам, с KPI
debtsRouter.get(
  '/debtors',
  requirePerm('debts.manage', 'reports.view'),
  asyncHandler(async (req, res) => {
    const status = req.query.status === 'closed' ? 'closed' : 'active';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const sort = typeof req.query.sort === 'string' ? req.query.sort : 'amount';
    const params: unknown[] = [];
    let search = '';
    if (q) {
      params.push(`%${q}%`);
      const digits = q.replace(/\D/g, '');
      search = `AND (LOWER(c.name) LIKE $1${digits.length >= 3 ? ` OR c.phone LIKE $2` : ''})`;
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
              (ARRAY_AGG(COALESCE(NULLIF(u.full_name, ''), u.username) ORDER BY x.created_at DESC))[1] AS created_by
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

// История долга клиента: начисления, погашения, списания
debtsRouter.get(
  '/customers/:id(\\d+)',
  requirePerm('debts.manage', 'reports.view'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const c = await query('SELECT id, name, phone FROM customers WHERE id = $1', [id]);
    if (!c.rows[0]) throw new HttpError(404, 'Клиент не найден');
    const debts = await query(
      `SELECT x.*, COALESCE(NULLIF(u.full_name, ''), u.username) AS created_by_name, st.name AS station_name
       FROM (${DEBT_ROWS}) x
       LEFT JOIN users u ON u.id = x.created_by
       LEFT JOIN sessions se ON se.id = x.session_id
       LEFT JOIN stations st ON st.id = se.station_id
       WHERE x.customer_id = $1 ORDER BY x.created_at`,
      [id],
    );
    const pays = await query(
      `SELECT p.id, p.created_at, p.amount, p.method, p.debt_id, p.note,
              COALESCE(NULLIF(u.full_name, ''), u.username) AS user_name
       FROM payments p JOIN debts d ON d.id = p.debt_id
       LEFT JOIN users u ON u.id = p.created_by
       WHERE d.customer_id = $1 AND p.voided_at IS NULL AND d.voided_at IS NULL
       ORDER BY p.created_at`,
      [id],
    );
    const events: Array<{ type: string; at: Date; amount: number; title: string; user: string | null; debtId: number; paymentId?: number; method?: string }> = [];
    for (const d of debts.rows) {
      events.push({
        type: 'debt',
        at: d.created_at,
        amount: num(d.amount),
        title:
          d.reason ||
          (d.source === 'session' ? `Сессия #${d.session_id}${d.station_name ? ` · ${d.station_name}` : ''}` : d.source === 'sale' ? `Бар, чек #${d.sale_id}` : 'Долг'),
        user: d.created_by_name,
        debtId: d.id,
      });
      if (num(d.written_off) > 0) {
        events.push({
          type: 'writeoff',
          at: d.written_off_at,
          amount: -num(d.written_off),
          title: `Списано: ${d.written_off_reason}`,
          user: null,
          debtId: d.id,
        });
      }
    }
    for (const p of pays.rows) {
      events.push({
        type: 'payment',
        at: p.created_at,
        amount: -num(p.amount),
        title: p.method === 'cash' ? 'Оплата наличными' : 'Оплата картой',
        user: p.user_name,
        debtId: p.debt_id,
        paymentId: p.id,
        method: p.method,
      });
    }
    events.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
    const total = debts.rows.reduce((s, d) => s + num(d.amount), 0);
    const paid = debts.rows.reduce((s, d) => s + num(d.paid), 0);
    const writtenOff = debts.rows.reduce((s, d) => s + num(d.written_off), 0);
    const oldestActive = debts.rows.find((d) => num(d.remaining) > 0);
    res.json({
      customer: c.rows[0],
      total,
      paid,
      writtenOff,
      remaining: Math.max(0, total - paid - writtenOff),
      oldestActiveAt: oldestActive?.created_at ?? null,
      dueDate: oldestActive?.due_date ?? null,
      events,
    });
  }),
);

// Новый долг вручную («под запись»)
debtsRouter.post(
  '/',
  requirePerm('debts.manage'),
  asyncHandler(async (req, res) => {
    const b = parseBody(
      customerRefSchema.extend({
        amount: z.number().int().positive('Сумма должна быть больше нуля'),
        reason: z.string().trim().max(200).optional().default(''),
        dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      }),
      req.body,
    );
    const out = await withTx(async (client) => {
      const customerId = await resolveCustomer(client, b);
      const shift = await getOpenShift(client);
      const { rows } = await client.query<{ id: number }>(
        `INSERT INTO debts (customer_id, amount, reason, due_date, source, shift_id, created_by)
         VALUES ($1, $2, $3, $4, 'manual', $5, $6) RETURNING id`,
        [customerId, b.amount, b.reason, b.dueDate ?? null, shift?.id ?? null, req.user!.id],
      );
      await audit(client, req.user!.id, 'debt.create', 'debt', rows[0].id, null, { customerId, amount: b.amount, reason: b.reason });
      return { id: rows[0].id, customerId };
    });
    res.status(201).json(out);
  }),
);

/** Активные долги клиента в порядке возраста (для погашения/списания по FIFO) */
async function lockActiveDebts(client: import('pg').PoolClient, customerId: number) {
  const { rows } = await client.query<{ id: number; remaining: string }>(
    `SELECT x.id, x.remaining FROM (${DEBT_ROWS}) x WHERE x.customer_id = $1 AND x.remaining > 0 ORDER BY x.created_at, x.id`,
    [customerId],
  );
  if (rows.length) await client.query('SELECT id FROM debts WHERE id = ANY($1::int[]) FOR UPDATE', [rows.map((r) => r.id)]);
  return rows.map((r) => ({ id: r.id, remaining: num(r.remaining) }));
}

// Приём оплаты долга: частично или полностью, метод обязателен (иначе кассы не сойдутся)
debtsRouter.post(
  '/customers/:id(\\d+)/pay',
  requirePerm('debts.manage'),
  asyncHandler(async (req, res) => {
    const customerId = parseId(req.params.id);
    const b = parseBody(
      z.object({
        amount: z.number().int().positive('Сумма должна быть больше нуля'),
        method: z.enum(['cash', 'card'], { errorMap: () => ({ message: 'Выберите способ оплаты' }) }),
      }),
      req.body,
    );
    const out = await withTx(async (client) => {
      const shift = await requireOpenShift(client);
      const debts = await lockActiveDebts(client, customerId);
      const totalRemaining = debts.reduce((s, d) => s + d.remaining, 0);
      if (totalRemaining <= 0) throw new HttpError(400, 'У клиента нет активных долгов');
      if (b.amount > totalRemaining) {
        throw new HttpError(400, `Сумма больше остатка (${totalRemaining})`, 'VALIDATION', 'amount');
      }
      let left = b.amount;
      for (const d of debts) {
        if (left <= 0) break;
        const part = Math.min(left, d.remaining);
        await client.query(
          `INSERT INTO payments (created_by, shift_id, method, amount, source, debt_id) VALUES ($1, $2, $3, $4, 'debt', $5)`,
          [req.user!.id, shift.id, b.method, part, d.id],
        );
        left -= part;
      }
      return { paid: b.amount, remaining: totalRemaining - b.amount, closed: totalRemaining - b.amount === 0 };
    });
    res.json(out);
  }),
);

// Списать долг (вместо удаления): остаётся в истории и аудите; лимит у сотрудника
debtsRouter.post(
  '/customers/:id(\\d+)/writeoff',
  requirePerm('debts.manage'),
  asyncHandler(async (req, res) => {
    const customerId = parseId(req.params.id);
    const b = parseBody(
      z.object({ reason: z.string().trim().min(2, 'Укажите причину списания').max(200), amount: z.number().int().positive().optional() }),
      req.body,
    );
    const user = req.user!;
    const out = await withTx(async (client) => {
      const debts = await lockActiveDebts(client, customerId);
      const totalRemaining = debts.reduce((s, d) => s + d.remaining, 0);
      if (totalRemaining <= 0) throw new HttpError(400, 'У клиента нет активных долгов');
      const amount = Math.min(b.amount ?? totalRemaining, totalRemaining);
      if (amount > user.writeoffLimit) {
        throw new HttpError(403, `Ваш лимит списания — ${user.writeoffLimit} сум`, 'WRITEOFF_LIMIT');
      }
      let left = amount;
      for (const d of debts) {
        if (left <= 0) break;
        const part = Math.min(left, d.remaining);
        await client.query(
          `UPDATE debts SET written_off = written_off + $1, written_off_reason = $2, written_off_by = $3, written_off_at = now()
           WHERE id = $4`,
          [part, b.reason, user.id, d.id],
        );
        left -= part;
      }
      await audit(client, user.id, 'debt.writeoff', 'customer', customerId, { remaining: totalRemaining }, { writtenOff: amount }, b.reason);
      return { writtenOff: amount, remaining: totalRemaining - amount };
    });
    res.json(out);
  }),
);

// Отмена ошибочного погашения (в аудит)
debtsRouter.post(
  '/payments/:id(\\d+)/void',
  requirePerm('session.void'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 200) : '';
    await withTx(async (client) => {
      const cur = await client.query(
        `SELECT p.amount, p.method, p.debt_id, sh.status AS shift_status FROM payments p
         LEFT JOIN shifts sh ON sh.id = p.shift_id
         WHERE p.id = $1 AND p.source = 'debt' AND p.voided_at IS NULL FOR UPDATE OF p`,
        [id],
      );
      if (!cur.rows[0]) throw new HttpError(404, 'Платёж не найден');
      if (cur.rows[0].shift_status && cur.rows[0].shift_status !== 'open') {
        throw new HttpError(400, 'Платёж уже вошёл в сданную смену');
      }
      await client.query('UPDATE payments SET voided_at = now() WHERE id = $1', [id]);
      await audit(client, req.user!.id, 'debt.payment_void', 'payment', id, { amount: num(cur.rows[0].amount), method: cur.rows[0].method }, null, reason);
    });
    res.json({ ok: true });
  }),
);
