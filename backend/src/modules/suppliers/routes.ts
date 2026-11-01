import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { requireModule } from '../../lib/modules.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, can, requirePerm, type AuthUser } from '../../middleware/auth.js';
import { num, withTx, type Db } from '../../lib/db.js';
import { audit } from '../../lib/audit.js';
import { getOpenShift } from '../../lib/shift.js';

/**
 * Поставщики и долг поставщику (миграция 030).
 * Долг = приходы поставщика − оплаты. Оплата — расход «Закупка» (наличные — из кассы смены);
 * удалили расход — оплата больше не считается.
 */
export const suppliersRouter = Router();
suppliersRouter.use(authRequired, requireModule('bar'));

/** Оплаты, которые считаются: расход не удалён */
const LIVE_PAYMENTS = `supplier_payments p LEFT JOIN expenses e ON e.id = p.expense_id WHERE (e.id IS NULL OR e.deleted_at IS NULL)`;

const SUPPLIER_TOTALS = `
  SELECT s.id, s.name, s.phone, s.note, s.is_active, s.created_at,
         COALESCE(b.total, 0)::bigint AS bought, COALESCE(b.n, 0)::int AS receipts, b.last_at,
         COALESCE(pd.total, 0)::bigint AS paid
  FROM suppliers s
  LEFT JOIN (SELECT supplier_id, SUM(total) AS total, COUNT(*) AS n, MAX(created_at) AS last_at FROM stock_receipts WHERE supplier_id IS NOT NULL GROUP BY 1) b
    ON b.supplier_id = s.id
  LEFT JOIN (SELECT p.supplier_id, SUM(p.amount) AS total FROM ${LIVE_PAYMENTS} GROUP BY 1) pd ON pd.supplier_id = s.id`;

function supplierView(r: Record<string, unknown>, withMoney: boolean) {
  const bought = num(r.bought as string);
  const paid = num(r.paid as string);
  return {
    id: r.id as number,
    name: r.name as string,
    phone: r.phone as string,
    note: r.note as string,
    isActive: r.is_active as boolean,
    receipts: r.receipts as number,
    lastReceiptAt: (r.last_at as Date | null) ?? null,
    // Деньги — тем, кто ведёт закупки или смотрит отчёты; кассиру для прихода нужен только список
    ...(withMoney ? { bought, paid, debt: Math.max(0, bought - paid) } : {}),
  };
}

const seesMoney = (u: AuthUser | undefined) => can(u, 'bar.manage') || can(u, 'reports.view') || can(u, 'expenses.manage');

/** Долг поставщику сейчас */
export async function supplierDebt(db: Db, supplierId: number): Promise<number> {
  const { rows } = await db.query(`${SUPPLIER_TOTALS} WHERE s.id = $1`, [supplierId]);
  if (!rows[0]) throw new HttpError(404, 'Поставщик не найден');
  return Math.max(0, num(rows[0].bought) - num(rows[0].paid));
}

/** Поставщик по названию: найти (без учёта регистра) или завести */
export async function findOrCreateSupplier(db: Db, name: string): Promise<{ id: number; name: string }> {
  const n = name.trim();
  const found = await db.query<{ id: number; name: string }>('SELECT id, name FROM suppliers WHERE LOWER(name) = LOWER($1)', [n]);
  if (found.rows[0]) return found.rows[0];
  const r = await db.query<{ id: number; name: string }>(
    `INSERT INTO suppliers (name) VALUES ($1)
     ON CONFLICT (club_id, LOWER(name)) DO UPDATE SET name = suppliers.name RETURNING id, name`,
    [n],
  );
  return r.rows[0];
}

/**
 * Оплата поставщику: расход «Закупка» (наличные — только при открытой смене, из её кассы) и запись оплаты.
 * Используется и при приходе (оплата сразу), и для погашения долга позже.
 */
export async function paySupplier(
  db: Db,
  a: { supplierId: number; supplierName: string; amount: number; method: 'cash' | 'card'; receiptId: number | null; note: string; user: AuthUser },
): Promise<{ paymentId: number; expenseId: number }> {
  const shift = await getOpenShift(db);
  if (a.method === 'cash' && !shift) throw new HttpError(400, 'Смена не открыта — оплатить из кассы нельзя. Откройте смену или оплатите картой.', 'NO_SHIFT', 'method');
  const e = await db.query<{ id: number }>(
    `INSERT INTO expenses (amount, category, payment_method, comment, shift_id, created_by)
     VALUES ($1, 'purchase', $2, $3, $4, $5) RETURNING id`,
    [a.amount, a.method, `Оплата поставщику «${a.supplierName}»${a.note ? `: ${a.note}` : ''}`.slice(0, 300), shift?.id ?? null, a.user.id],
  );
  const p = await db.query<{ id: number }>(
    `INSERT INTO supplier_payments (supplier_id, receipt_id, amount, method, expense_id, shift_id, note, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [a.supplierId, a.receiptId, a.amount, a.method, e.rows[0].id, shift?.id ?? null, a.note.slice(0, 200), a.user.id],
  );
  return { paymentId: p.rows[0].id, expenseId: e.rows[0].id };
}

// Список: у кого сколько куплено, оплачено и сколько должны (кассиру — только названия)
suppliersRouter.get(
  '/',
  requirePerm('bar.sell', 'bar.manage', 'reports.view', 'expenses.manage'),
  asyncHandler(async (req, res) => {
    const { rows } = await query(`${SUPPLIER_TOTALS} ORDER BY s.is_active DESC, (COALESCE(b.total, 0) - COALESCE(pd.total, 0)) DESC, s.name`);
    const money = seesMoney(req.user);
    const list = rows.map((r) => supplierView(r, money));
    res.json({ suppliers: list, totalDebt: money ? list.reduce((s, x) => s + (x.debt ?? 0), 0) : null });
  }),
);

const supplierSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название поставщика').max(80, 'Название — до 80 символов'),
  phone: z.string().trim().max(20, 'Телефон — до 20 символов').optional().default(''),
  note: z.string().trim().max(200, 'Заметка — до 200 символов').optional().default(''),
  isActive: z.boolean().optional().default(true),
});

suppliersRouter.post(
  '/',
  requirePerm('bar.manage'),
  asyncHandler(async (req, res) => {
    const d = parseBody(supplierSchema, req.body);
    const dup = await query('SELECT 1 FROM suppliers WHERE LOWER(name) = LOWER($1)', [d.name]);
    if (dup.rowCount) throw new HttpError(409, 'Такой поставщик уже есть', 'DUPLICATE', 'name');
    const { rows } = await query<{ id: number }>('INSERT INTO suppliers (name, phone, note, is_active) VALUES ($1, $2, $3, $4) RETURNING id', [
      d.name, d.phone, d.note, d.isActive,
    ]);
    await audit(pool, req.user!.id, 'supplier.create', 'supplier', rows[0].id, null, { name: d.name });
    res.status(201).json({ id: rows[0].id });
  }),
);

suppliersRouter.put(
  '/:id(\\d+)',
  requirePerm('bar.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const d = parseBody(supplierSchema, req.body);
    const dup = await query('SELECT 1 FROM suppliers WHERE LOWER(name) = LOWER($1) AND id <> $2', [d.name, id]);
    if (dup.rowCount) throw new HttpError(409, 'Такой поставщик уже есть', 'DUPLICATE', 'name');
    const { rowCount } = await query('UPDATE suppliers SET name = $1, phone = $2, note = $3, is_active = $4 WHERE id = $5', [d.name, d.phone, d.note, d.isActive, id]);
    if (!rowCount) throw new HttpError(404, 'Поставщик не найден');
    res.json({ ok: true });
  }),
);

// Карточка поставщика: долг, приходы и оплаты
suppliersRouter.get(
  '/:id(\\d+)',
  requirePerm('bar.manage', 'reports.view', 'expenses.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const s = (await query(`${SUPPLIER_TOTALS} WHERE s.id = $1`, [id])).rows[0];
    if (!s) throw new HttpError(404, 'Поставщик не найден');
    const [receipts, payments] = await Promise.all([
      query(
        `SELECT r.id, r.total, r.items_count, r.created_at, r.comment, COALESCE(NULLIF(u.full_name, ''), u.username) AS by,
                COALESCE((SELECT SUM(p.amount) FROM ${LIVE_PAYMENTS} AND p.receipt_id = r.id), 0) AS paid_now
         FROM stock_receipts r LEFT JOIN users u ON u.id = r.created_by
         WHERE r.supplier_id = $1 ORDER BY r.created_at DESC LIMIT 100`,
        [id],
      ),
      query(
        `SELECT p.id, p.amount, p.method, p.note, p.created_at, p.receipt_id, (e.deleted_at IS NOT NULL) AS cancelled,
                COALESCE(NULLIF(u.full_name, ''), u.username) AS by
         FROM supplier_payments p LEFT JOIN expenses e ON e.id = p.expense_id LEFT JOIN users u ON u.id = p.created_by
         WHERE p.supplier_id = $1 ORDER BY p.created_at DESC LIMIT 100`,
        [id],
      ),
    ]);
    res.json({
      ...supplierView(s, true),
      receiptsList: receipts.rows.map((r) => ({
        id: r.id,
        total: num(r.total),
        itemsCount: r.items_count,
        createdAt: r.created_at,
        comment: r.comment,
        by: r.by,
        paidAtReceipt: num(r.paid_now),
      })),
      payments: payments.rows.map((p) => ({
        id: p.id,
        amount: num(p.amount),
        method: p.method,
        note: p.note,
        createdAt: p.created_at,
        receiptId: p.receipt_id,
        cancelled: p.cancelled,
        by: p.by,
      })),
    });
  }),
);

// Оплатить долг поставщику (частично или полностью) — расход «Закупка»
suppliersRouter.post(
  '/:id(\\d+)/payments',
  requirePerm('expenses.manage'),
  requireModule('expenses'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const d = parseBody(
      z.object({
        amount: z.number().int().min(1, 'Укажите сумму').max(10_000_000_000),
        method: z.enum(['cash', 'card']),
        note: z.string().trim().max(200).optional().default(''),
      }),
      req.body,
    );
    const out = await withTx(async (client) => {
      const s = (await client.query<{ id: number; name: string }>('SELECT id, name FROM suppliers WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!s) throw new HttpError(404, 'Поставщик не найден');
      const debt = await supplierDebt(client, id);
      if (debt <= 0) throw new HttpError(400, `Долга перед «${s.name}» нет`, 'NO_DEBT', 'amount');
      if (d.amount > debt) throw new HttpError(400, `Больше долга: должны ${debt.toLocaleString('ru-RU')} сум`, 'VALIDATION', 'amount');
      const r = await paySupplier(client, { supplierId: id, supplierName: s.name, amount: d.amount, method: d.method, receiptId: null, note: d.note, user: req.user! });
      await audit(client, req.user!.id, 'supplier.payment', 'supplier', id, { debt }, { amount: d.amount, method: d.method, debt: debt - d.amount });
      return { ...r, debt: debt - d.amount };
    });
    res.status(201).json(out);
  }),
);
