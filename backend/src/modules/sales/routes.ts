import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, can, requirePerm } from '../../middleware/auth.js';
import { config } from '../../config.js';
import { withTx, num } from '../../lib/db.js';
import { requireOpenShift } from '../../lib/shift.js';
import { settle, settlementSchema } from '../../lib/settlement.js';
import { getSettings } from '../../lib/settings.js';
import { audit } from '../../lib/audit.js';
import { todayInClubTz } from '../../lib/clock.js';
import { notifyLowStock } from '../../lib/notifier.js';
import { sessionBarSales } from '../sessions/service.js';

export const salesRouter = Router();
salesRouter.use(authRequired);

const createSchema = z
  .object({
    items: z
      .array(z.object({ productId: z.number().int(), qty: z.number().int().min(1).max(99) }))
      .min(1, 'Корзина пуста'),
    // Либо оплата сразу (settlement), либо привязка к активной сессии (оплатят при закрытии)
    sessionId: z.number().int().optional(),
    settlement: settlementSchema.optional(),
    paymentMethod: z.enum(['cash', 'card', 'transfer']).optional(), // совместимость со старым клиентом
    note: z.string().max(300).optional().default(''),
  })
  .refine((d) => !!d.sessionId !== !!(d.settlement || d.paymentMethod), {
    message: 'Выберите оплату или точку (что-то одно)',
    path: ['sessionId'],
  });

salesRouter.post(
  '/',
  requirePerm('bar.sell'),
  asyncHandler(async (req, res) => {
    const b = parseBody(createSchema, req.body);
    const user = req.user!;

    const out = await withTx(async (client) => {
      const shift = await requireOpenShift(client);
      if (b.sessionId) {
        const s = await client.query(`SELECT 1 FROM sessions WHERE id = $1 AND status = 'active' FOR UPDATE`, [b.sessionId]);
        if (!s.rowCount) throw new HttpError(400, 'На этой точке нет активной сессии', 'NOT_ACTIVE');
      }
      const settings = await getSettings(client);

      // Цены и себестоимость — из базы (работник не может подменить цену); строки блокируются для склада
      const qtyById = new Map<number, number>();
      for (const it of b.items) qtyById.set(it.productId, (qtyById.get(it.productId) ?? 0) + it.qty);
      const prods = await client.query<{
        id: number; name: string; price: number; cost_price: number; is_active: boolean;
        track_stock: boolean; stock_qty: number; low_stock_threshold: number;
      }>(
        `SELECT id, name, price, cost_price, is_active, track_stock, stock_qty, low_stock_threshold
         FROM products WHERE id = ANY($1::int[]) FOR UPDATE`,
        [[...qtyById.keys()]],
      );
      const byId = new Map(prods.rows.map((p) => [p.id, p]));

      let total = 0;
      const lines: Array<{ p: (typeof prods.rows)[number]; qty: number; amount: number }> = [];
      for (const [pid, qty] of qtyById) {
        const p = byId.get(pid);
        if (!p) throw new HttpError(400, 'Товар не найден');
        if (!p.is_active) throw new HttpError(400, `Товар «${p.name}» недоступен`);
        if (p.track_stock && !settings.allowNegativeStock && p.stock_qty < qty) {
          throw new HttpError(
            409,
            p.stock_qty <= 0 ? `«${p.name}» закончился` : `«${p.name}»: на складе только ${p.stock_qty}`,
            'OUT_OF_STOCK',
          );
        }
        const amount = p.price * qty;
        total += amount;
        lines.push({ p, qty, amount });
      }

      const sale = await client.query<{ id: number; created_at: Date }>(
        `INSERT INTO sales (created_by, session_id, payment_method, total, note, shift_id)
         VALUES ($1, $2, NULL, $3, $4, $5) RETURNING id, created_at`,
        [user.id, b.sessionId ?? null, total, b.note, shift.id],
      );
      const saleId = sale.rows[0].id;

      const lowStockIds: number[] = [];
      for (const l of lines) {
        await client.query(
          `INSERT INTO sale_items (sale_id, product_id, product_name, unit_price, qty, amount, unit_cost)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [saleId, l.p.id, l.p.name, l.p.price, l.qty, l.amount, l.p.cost_price],
        );
        if (l.p.track_stock) {
          await client.query('UPDATE products SET stock_qty = stock_qty - $1 WHERE id = $2', [l.qty, l.p.id]);
          await client.query(
            `INSERT INTO stock_moves (product_id, qty_delta, kind, sale_id, unit_cost, created_by)
             VALUES ($1, $2, 'sale', $3, $4, $5)`,
            [l.p.id, -l.qty, saleId, l.p.cost_price, user.id],
          );
          const after = l.p.stock_qty - l.qty;
          if (after <= l.p.low_stock_threshold && l.p.stock_qty > l.p.low_stock_threshold) lowStockIds.push(l.p.id);
          else if (after <= 0 && l.p.stock_qty > 0) lowStockIds.push(l.p.id);
        }
      }

      let paymentMethod: string | null = null;
      let debtAmount = 0;
      if (!b.sessionId) {
        let settlement = b.settlement ?? { payments: [] };
        if (!b.settlement && b.paymentMethod) {
          settlement = { payments: total > 0 ? [{ method: b.paymentMethod === 'transfer' ? 'card' : b.paymentMethod, amount: total }] : [] };
        }
        const r = await settle(client, {
          due: total,
          settlement,
          source: 'sale',
          saleId,
          user,
          shiftId: shift.id,
          debtReason: 'Бар',
        });
        paymentMethod = r.label;
        debtAmount = r.debtAmount;
        await client.query('UPDATE sales SET payment_method = $1, customer_id = $2 WHERE id = $3', [
          r.label,
          r.customerId,
          saleId,
        ]);
      }
      return { id: saleId, total, createdAt: sale.rows[0].created_at, paymentMethod, debtAmount, lowStockIds };
    });

    if (out.lowStockIds.length) notifyLowStock(out.lowStockIds).catch(() => {});
    res.status(201).json({ id: out.id, total: out.total, createdAt: out.createdAt, paymentMethod: out.paymentMethod, debtAmount: out.debtAmount });
  }),
);

/** Список продаж: без права на отчёты — только за сегодня */
salesRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const params: unknown[] = [];
    const p = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    const conditions: string[] = ['s.deleted_at IS NULL'];

    if (!can(req.user, 'reports.view')) {
      conditions.push(`(s.created_at AT TIME ZONE ${p(config.clubTimezone)})::date = ${p(todayInClubTz())}::date`);
    } else {
      const from = typeof req.query.from === 'string' ? req.query.from : null;
      const to = typeof req.query.to === 'string' ? req.query.to : null;
      if (from) conditions.push(`s.created_at >= ${p(from)}::timestamptz`);
      if (to) conditions.push(`s.created_at < ${p(to)}::timestamptz`);
      if (!from && !to) {
        conditions.push(`(s.created_at AT TIME ZONE ${p(config.clubTimezone)})::date = ${p(todayInClubTz())}::date`);
      }
    }
    if (req.query.shiftId) conditions.push(`s.shift_id = ${p(Number(req.query.shiftId))}`);
    const limit = Math.min(Number(req.query.limit ?? 100) || 100, 300);

    // Позиции агрегируются внутри своего чека (GROUP BY s.id) — s.total не суммируется
    const { rows } = await query(
      `SELECT s.id, s.created_at, s.total, s.payment_method, s.session_id, s.note, s.created_by AS created_by_id,
              u.username AS created_by, u.full_name AS created_by_name,
              st.name AS station_name, c.name AS customer_name, sh.status AS shift_status,
              COALESCE(
                json_agg(json_build_object('name', si.product_name, 'qty', si.qty, 'amount', si.amount)
                         ORDER BY si.id) FILTER (WHERE si.id IS NOT NULL),
                '[]'
              ) AS items
       FROM sales s
       JOIN users u ON u.id = s.created_by
       LEFT JOIN sessions se ON se.id = s.session_id
       LEFT JOIN stations st ON st.id = se.station_id
       LEFT JOIN customers c ON c.id = s.customer_id
       LEFT JOIN shifts sh ON sh.id = s.shift_id
       LEFT JOIN sale_items si ON si.sale_id = s.id
       WHERE ${conditions.join(' AND ')}
       GROUP BY s.id, u.username, u.full_name, st.name, c.name, sh.status
       ORDER BY s.created_at DESC
       LIMIT ${p(limit)}`,
      params,
    );
    res.json(
      rows.map((r) => ({
        id: r.id,
        createdAt: r.created_at,
        total: num(r.total),
        paymentMethod: r.payment_method,
        sessionId: r.session_id,
        stationName: r.station_name,
        customerName: r.customer_name,
        note: r.note,
        createdBy: r.created_by_name || r.created_by,
        createdById: r.created_by_id,
        editable: r.shift_status === 'open' && (r.session_id === null || r.payment_method === null),
        items: r.items,
      })),
    );
  }),
);

/** Товары, висящие на конкретной активной сессии */
salesRouter.get(
  '/session/:sessionId(\\d+)',
  asyncHandler(async (req, res) => {
    const sessionId = parseId(req.params.sessionId);
    res.json(await sessionBarSales(pool, sessionId));
  }),
);

/** Удаление продажи: работник — только свою и в первые 5 минут, с правом session.void — любую в открытой смене */
salesRouter.delete(
  '/:id(\\d+)',
  requirePerm('bar.sell', 'session.void'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const user = req.user!;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 200) : '';

    await withTx(async (client) => {
      const cur = await client.query<{
        created_at: Date; created_by: number; shift_id: number | null; deleted_at: Date | null;
        session_id: number | null; payment_method: string | null; total: string; shift_status: string | null;
      }>(
        `SELECT s.created_at, s.created_by, s.shift_id, s.deleted_at, s.session_id, s.payment_method, s.total,
                sh.status AS shift_status
         FROM sales s LEFT JOIN shifts sh ON sh.id = s.shift_id
         WHERE s.id = $1 FOR UPDATE OF s`,
        [id],
      );
      const s = cur.rows[0];
      if (!s || s.deleted_at) throw new HttpError(404, 'Продажа не найдена');

      if (!can(user, 'session.void')) {
        if (s.created_by !== user.id) throw new HttpError(403, 'Можно удалить только свою продажу');
        const ageMs = Date.now() - new Date(s.created_at).getTime();
        if (ageMs > 5 * 60 * 1000) {
          throw new HttpError(403, 'Удалить продажу старше 5 минут может только администратор');
        }
      }
      if (s.shift_id !== null && s.shift_status !== 'open') {
        throw new HttpError(400, 'Продажа уже вошла в сданную смену');
      }
      if (s.session_id !== null && s.payment_method !== null) {
        throw new HttpError(400, 'Продажа оплачена вместе с сессией — удалить нельзя');
      }

      await client.query('UPDATE sales SET deleted_at = now(), deleted_by = $1 WHERE id = $2', [user.id, id]);
      // Возврат на склад, аннулирование оплаты и долга этой продажи
      const items = await client.query<{ product_id: number; qty: number; unit_cost: number }>(
        `SELECT si.product_id, si.qty, si.unit_cost FROM sale_items si
         JOIN products p ON p.id = si.product_id
         WHERE si.sale_id = $1 AND EXISTS (SELECT 1 FROM stock_moves m WHERE m.sale_id = $1 AND m.product_id = si.product_id)`,
        [id],
      );
      for (const it of items.rows) {
        await client.query('UPDATE products SET stock_qty = stock_qty + $1 WHERE id = $2', [it.qty, it.product_id]);
        await client.query(
          `INSERT INTO stock_moves (product_id, qty_delta, kind, sale_id, unit_cost, created_by)
           VALUES ($1, $2, 'sale_cancel', $3, $4, $5)`,
          [it.product_id, it.qty, id, it.unit_cost, user.id],
        );
      }
      await client.query('UPDATE payments SET voided_at = now() WHERE sale_id = $1 AND voided_at IS NULL', [id]);
      await client.query('UPDATE debts SET voided_at = now() WHERE sale_id = $1 AND voided_at IS NULL', [id]);
      await audit(client, user.id, 'sale.delete', 'sale', id, { total: num(s.total) }, null, reason);
    });
    res.json({ ok: true });
  }),
);
