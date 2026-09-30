import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { assertPerm, authRequired, requirePerm } from '../../middleware/auth.js';
import { audit } from '../../lib/audit.js';
import { num } from '../../lib/db.js';
import { normalizePhone } from '../../lib/phone.js';

export const customersRouter = Router();
customersRouter.use(authRequired);

/** Остаток долга по клиентам (подзапрос без размножения строк) */
export const CUSTOMER_DEBT_SQL = `
  SELECT d.customer_id,
         SUM(d.amount - d.written_off - COALESCE(p.paid, 0)) AS remaining
  FROM debts d
  LEFT JOIN (SELECT debt_id, SUM(amount) AS paid FROM payments
             WHERE voided_at IS NULL AND debt_id IS NOT NULL GROUP BY debt_id) p ON p.debt_id = d.id
  WHERE d.voided_at IS NULL
  GROUP BY d.customer_id`;

function view(r: Record<string, unknown>) {
  return {
    id: r.id,
    name: r.name,
    phone: r.phone,
    note: r.note,
    defaultDiscountPct: r.default_discount_pct,
    isActive: r.is_active,
    createdAt: r.created_at,
    debt: Math.max(0, num(r.remaining)),
    visits: r.visits === undefined ? undefined : Number(r.visits),
    lastVisit: r.last_visit ?? null,
  };
}

// Поиск/список клиентов (автокомплит по имени и телефону)
customersRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const limit = Math.min(Number(req.query.limit ?? 20) || 20, 200);
    const params: unknown[] = [];
    let where = 'c.is_active';
    if (q) {
      params.push(`%${q.toLowerCase()}%`);
      const digits = q.replace(/\D/g, '');
      where += ` AND (LOWER(c.name) LIKE $1${digits.length >= 3 ? ` OR c.phone LIKE $2` : ''})`;
      if (digits.length >= 3) params.push(`%${digits}%`);
    }
    params.push(limit);
    const { rows } = await query(
      `SELECT c.*, COALESCE(dd.remaining, 0) AS remaining, COALESCE(v.visits, 0) AS visits, v.last_visit
       FROM customers c
       LEFT JOIN (${CUSTOMER_DEBT_SQL}) dd ON dd.customer_id = c.id
       LEFT JOIN (SELECT customer_id, COUNT(*) AS visits, MAX(started_at) AS last_visit
                  FROM sessions WHERE customer_id IS NOT NULL AND status = 'closed' GROUP BY customer_id) v
             ON v.customer_id = c.id
       WHERE ${where}
       ORDER BY v.last_visit DESC NULLS LAST, c.name
       LIMIT $${params.length}`,
      params,
    );
    res.json(rows.map(view));
  }),
);

customersRouter.get(
  '/:id(\\d+)',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { rows } = await query(
      `SELECT c.*, COALESCE(dd.remaining, 0) AS remaining FROM customers c
       LEFT JOIN (${CUSTOMER_DEBT_SQL}) dd ON dd.customer_id = c.id WHERE c.id = $1`,
      [id],
    );
    if (!rows[0]) throw new HttpError(404, 'Клиент не найден');
    const sessions = await query(
      `SELECT se.id, se.started_at, se.ended_at, se.minutes, COALESCE(se.total_due, se.amount_final) AS total,
              se.payment_method, st.name AS station_name
       FROM sessions se JOIN stations st ON st.id = se.station_id
       WHERE se.customer_id = $1 AND se.status = 'closed'
       ORDER BY se.started_at DESC LIMIT 20`,
      [id],
    );
    res.json({
      ...view(rows[0]),
      sessions: sessions.rows.map((s) => ({
        id: s.id,
        startedAt: s.started_at,
        endedAt: s.ended_at,
        minutes: s.minutes,
        total: num(s.total),
        paymentMethod: s.payment_method,
        stationName: s.station_name,
      })),
    });
  }),
);

const customerSchema = z.object({
  name: z.string().trim().min(1, 'Укажите имя').max(100),
  phone: z.string().max(30).optional().default(''),
  note: z.string().max(300).optional().default(''),
  defaultDiscountPct: z.number().int().min(0).max(100).optional().default(0),
});

customersRouter.post(
  '/',
  requirePerm('session.start', 'debts.manage', 'settings.manage'),
  asyncHandler(async (req, res) => {
    const b = parseBody(customerSchema, req.body);
    if (b.defaultDiscountPct > 0) assertPerm(req.user, 'discount.apply', 'Нет права назначать скидку');
    const phone = normalizePhone(b.phone);
    if (phone) {
      const dup = await query('SELECT id, name FROM customers WHERE phone = $1', [phone]);
      if (dup.rows[0]) throw new HttpError(409, `Телефон уже у клиента «${dup.rows[0].name}»`, 'DUPLICATE', 'phone');
    }
    const { rows } = await query<{ id: number }>(
      `INSERT INTO customers (name, phone, note, default_discount_pct) VALUES ($1, $2, $3, $4) RETURNING id`,
      [b.name, phone, b.note, b.defaultDiscountPct],
    );
    res.status(201).json({ id: rows[0].id });
  }),
);

customersRouter.put(
  '/:id(\\d+)',
  requirePerm('debts.manage', 'settings.manage', 'session.start'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(customerSchema.extend({ isActive: z.boolean().optional().default(true) }), req.body);
    const old = await query('SELECT name, phone, default_discount_pct, is_active FROM customers WHERE id = $1', [id]);
    if (!old.rows[0]) throw new HttpError(404, 'Клиент не найден');
    if (b.defaultDiscountPct !== old.rows[0].default_discount_pct) {
      assertPerm(req.user, 'discount.apply', 'Нет права назначать скидку');
    }
    const phone = normalizePhone(b.phone);
    if (phone) {
      const dup = await query('SELECT id, name FROM customers WHERE phone = $1 AND id <> $2', [phone, id]);
      if (dup.rows[0]) throw new HttpError(409, `Телефон уже у клиента «${dup.rows[0].name}»`, 'DUPLICATE', 'phone');
    }
    await query(
      `UPDATE customers SET name = $1, phone = $2, note = $3, default_discount_pct = $4, is_active = $5 WHERE id = $6`,
      [b.name, phone, b.note, b.defaultDiscountPct, b.isActive, id],
    );
    await audit(pool, req.user!.id, 'customer.update', 'customer', id, old.rows[0], { ...b, phone });
    res.json({ ok: true });
  }),
);
