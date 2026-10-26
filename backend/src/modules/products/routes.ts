import { Router } from 'express';
import { requireModule } from '../../lib/modules.js';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, can, requirePerm } from '../../middleware/auth.js';
import { withTx } from '../../lib/db.js';
import { audit } from '../../lib/audit.js';
import { getSettings } from '../../lib/settings.js';

export const productsRouter = Router();
productsRouter.use(authRequired, requireModule('bar'));

export const UNITS = ['pcs', 'l', 'kg', 'portion'] as const;

function productView(r: Record<string, unknown>) {
  const stock = Number(r.stock_qty);
  const threshold = Number(r.low_stock_threshold);
  return {
    id: r.id,
    name: r.name,
    price: r.price,
    category: r.category,
    isActive: r.is_active,
    sortOrder: r.sort_order,
    costPrice: r.cost_price,
    stockQty: stock,
    // На складе (если клуб ведёт склад отдельно от бара); продают только с бара
    warehouseQty: Number(r.warehouse_qty ?? 0),
    lowStockThreshold: threshold,
    unit: r.unit,
    trackStock: r.track_stock,
    barcode: r.barcode,
    isPinned: r.is_pinned,
    lowStock: !!r.track_stock && stock <= threshold,
    outOfStock: !!r.track_stock && stock <= 0,
  };
}

const PRODUCT_COLS = `id, name, price, category, is_active, sort_order, cost_price, stock_qty, warehouse_qty,
  low_stock_threshold, unit, track_stock, barcode, is_pinned`;

// Список товаров: без права управлять баром — только активные
productsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const onlyActive = !can(req.user, 'bar.manage');
    const { rows } = await query(
      `SELECT ${PRODUCT_COLS} FROM products ${onlyActive ? 'WHERE is_active' : ''}
       ORDER BY sort_order, name`,
    );
    res.json(rows.map(productView));
  }),
);

// Быстрый POS: закреплённые + самые продаваемые за 7 дней
productsRouter.get(
  '/top',
  asyncHandler(async (req, res) => {
    const limit = Math.min(Number(req.query.limit ?? 8) || 8, 24);
    const { rows } = await query(
      `SELECT ${PRODUCT_COLS.split(',').map((c) => 'p.' + c.trim()).join(', ')},
              COALESCE(t.qty, 0) AS sold_qty
       FROM products p
       LEFT JOIN (
         SELECT si.product_id, SUM(si.qty)::int AS qty
         FROM sale_items si JOIN sales s ON s.id = si.sale_id
         WHERE s.deleted_at IS NULL AND s.created_at >= now() - interval '7 days'
         GROUP BY si.product_id
       ) t ON t.product_id = p.id
       WHERE p.is_active
       ORDER BY p.is_pinned DESC, COALESCE(t.qty, 0) DESC, p.sort_order, p.name
       LIMIT $1`,
      [limit],
    );
    res.json(rows.map(productView));
  }),
);

const productSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название').max(60, 'Название — до 60 символов'),
  price: z.number().int().min(0, 'Цена не может быть отрицательной'),
  category: z.string().trim().max(40).optional().default(''),
  isActive: z.boolean().optional().default(true),
  sortOrder: z.number().int().optional().default(0),
  costPrice: z.number().int().min(0, 'Себестоимость не может быть отрицательной').optional().default(0),
  lowStockThreshold: z.number().int().min(0).optional().default(0),
  unit: z.enum(UNITS).optional().default('pcs'),
  trackStock: z.boolean().optional().default(true),
  barcode: z.string().trim().max(40).optional().default(''),
  isPinned: z.boolean().optional().default(false),
  // Начальный остаток — только при создании; дальше через приход/списание/инвентаризацию
  stockQty: z.number().int().min(0).optional(),
});

productsRouter.post(
  '/',
  requirePerm('bar.manage'),
  asyncHandler(async (req, res) => {
    const d = parseBody(productSchema, req.body);
    const id = await withTx(async (client) => {
      // Начальный остаток при отдельном складе — на склад; на бар его потом выдают
      const loc = (await getSettings(client)).separateWarehouse ? 'warehouse' : 'bar';
      const { rows } = await client.query<{ id: number }>(
        `INSERT INTO products (name, price, category, is_active, sort_order, cost_price,
                               low_stock_threshold, unit, track_stock, barcode, is_pinned, stock_qty, warehouse_qty)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
        [d.name, d.price, d.category, d.isActive, d.sortOrder, d.costPrice, d.lowStockThreshold, d.unit,
         d.trackStock, d.barcode, d.isPinned, loc === 'bar' ? d.stockQty ?? 0 : 0, loc === 'warehouse' ? d.stockQty ?? 0 : 0],
      );
      if (d.stockQty) {
        await client.query(
          `INSERT INTO stock_moves (product_id, qty_delta, kind, location, unit_cost, comment, created_by)
           VALUES ($1, $2, 'in', $3, $4, 'Начальный остаток', $5)`,
          [rows[0].id, d.stockQty, loc, d.costPrice, req.user!.id],
        );
      }
      return rows[0].id;
    });
    res.status(201).json({ id });
  }),
);

productsRouter.put(
  '/:id(\\d+)',
  requirePerm('bar.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const d = parseBody(productSchema, req.body);
    const old = await query('SELECT price, cost_price FROM products WHERE id = $1', [id]);
    if (!old.rows[0]) throw new HttpError(404, 'Товар не найден');
    await query(
      `UPDATE products SET name = $1, price = $2, category = $3, is_active = $4, sort_order = $5,
              cost_price = $6, low_stock_threshold = $7, unit = $8, track_stock = $9, barcode = $10, is_pinned = $11
       WHERE id = $12`,
      [d.name, d.price, d.category, d.isActive, d.sortOrder, d.costPrice, d.lowStockThreshold, d.unit,
       d.trackStock, d.barcode, d.isPinned, id],
    );
    if (old.rows[0].price !== d.price || old.rows[0].cost_price !== d.costPrice) {
      await audit(pool, req.user!.id, 'product.price_change', 'product', id,
        { price: old.rows[0].price, costPrice: old.rows[0].cost_price }, { price: d.price, costPrice: d.costPrice });
    }
    res.json({ ok: true });
  }),
);

productsRouter.delete(
  '/:id(\\d+)',
  requirePerm('bar.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    // Если товар уже продавался — не удаляем физически, а скрываем (история должна остаться)
    const used = await query(
      `SELECT 1 FROM sale_items WHERE product_id = $1
       UNION ALL SELECT 1 FROM stock_moves WHERE product_id = $1 LIMIT 1`,
      [id],
    );
    if (used.rowCount) {
      await query('UPDATE products SET is_active = FALSE WHERE id = $1', [id]);
      res.json({ ok: true, hidden: true });
      return;
    }
    const { rowCount } = await query('DELETE FROM products WHERE id = $1', [id]);
    if (!rowCount) throw new HttpError(404, 'Товар не найден');
    res.json({ ok: true, hidden: false });
  }),
);

/**
 * Движение товара. Ведёт кассир (право продавать бар) или администратор; владелец и админ видят всё в истории и журнале.
 * Отдельный склад выключен — всё на баре. Включён: приход — на склад, «В бар» переносит со склада на бар,
 * «На склад» — обратно; списание и инвентаризация — там, где указано. Больше, чем есть, не выдать и не списать.
 */
productsRouter.post(
  '/:id(\\d+)/stock',
  requirePerm('bar.sell', 'bar.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const d = parseBody(
      z.object({
        kind: z.enum(['in', 'writeoff', 'inventory', 'to_bar', 'to_warehouse']),
        qty: z.number().int().min(0).max(100000),
        location: z.enum(['bar', 'warehouse']).optional(),
        unitCost: z.number().int().min(0).optional(),
        comment: z.string().trim().max(200).optional().default(''),
      }),
      req.body,
    );
    if (d.kind !== 'inventory' && d.qty <= 0) throw new HttpError(400, 'Количество должно быть больше нуля', 'VALIDATION', 'qty');
    if (d.kind === 'writeoff' && d.comment.length < 2) {
      throw new HttpError(400, 'Укажите причину списания', 'VALIDATION', 'comment');
    }
    const result = await withTx(async (client) => {
      const { separateWarehouse } = await getSettings(client);
      if (!separateWarehouse && (d.kind === 'to_bar' || d.kind === 'to_warehouse')) {
        throw new HttpError(400, 'Отдельный склад выключен в настройках клуба — весь товар на баре', 'VALIDATION', 'kind');
      }
      const cur = await client.query<{ name: string; stock_qty: number; warehouse_qty: number; cost_price: number }>(
        'SELECT name, stock_qty, warehouse_qty, cost_price FROM products WHERE id = $1 FOR UPDATE',
        [id],
      );
      const p = cur.rows[0];
      if (!p) throw new HttpError(404, 'Товар не найден');
      // Где меняется остаток: без отдельного склада — всегда бар; приход по умолчанию — на склад
      const loc: 'bar' | 'warehouse' = !separateWarehouse ? 'bar' : d.location ?? (d.kind === 'in' ? 'warehouse' : 'bar');
      const have = (l: 'bar' | 'warehouse') => (l === 'bar' ? p.stock_qty : p.warehouse_qty);
      const moves: Array<{ loc: 'bar' | 'warehouse'; delta: number }> = [];
      if (d.kind === 'in') moves.push({ loc, delta: d.qty });
      else if (d.kind === 'inventory') moves.push({ loc, delta: d.qty - have(loc) });
      else if (d.kind === 'writeoff') {
        if (d.qty > have(loc)) throw new HttpError(409, `Списать можно не больше ${have(loc)} — столько ${loc === 'bar' ? 'на баре' : 'на складе'}`, 'NOT_ENOUGH', 'qty');
        moves.push({ loc, delta: -d.qty });
      } else {
        const from = d.kind === 'to_bar' ? 'warehouse' : 'bar';
        const to = d.kind === 'to_bar' ? 'bar' : 'warehouse';
        if (d.qty > have(from)) throw new HttpError(409, `${from === 'warehouse' ? 'На складе' : 'На баре'} только ${have(from)} — больше не перенести`, 'NOT_ENOUGH', 'qty');
        moves.push({ loc: from, delta: -d.qty }, { loc: to, delta: d.qty });
      }
      for (const m of moves) {
        if (m.delta === 0) continue;
        await client.query(
          `UPDATE products SET ${m.loc === 'bar' ? 'stock_qty = stock_qty' : 'warehouse_qty = warehouse_qty'} + $1, track_stock = TRUE,
                  cost_price = COALESCE($2, cost_price)
           WHERE id = $3`,
          [m.delta, d.kind === 'in' && d.unitCost !== undefined ? d.unitCost : null, id],
        );
        await client.query(
          `INSERT INTO stock_moves (product_id, qty_delta, kind, location, unit_cost, comment, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [id, m.delta, d.kind, m.loc, d.unitCost ?? p.cost_price, d.comment, req.user!.id],
        );
      }
      const after = await client.query<{ stock_qty: number; warehouse_qty: number }>('SELECT stock_qty, warehouse_qty FROM products WHERE id = $1', [id]);
      // Всё, что не продажа, видно владельцу в журнале: кто, что, сколько
      await audit(
        client,
        req.user!.id,
        `stock.${d.kind}`,
        'product',
        id,
        { bar: p.stock_qty, warehouse: p.warehouse_qty },
        { bar: after.rows[0].stock_qty, warehouse: after.rows[0].warehouse_qty, qty: d.qty, location: loc },
        d.comment,
      );
      return { stockQty: after.rows[0].stock_qty, warehouseQty: after.rows[0].warehouse_qty };
    });
    res.json(result);
  }),
);

productsRouter.get(
  '/:id(\\d+)/moves',
  requirePerm('bar.sell', 'bar.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { rows } = await query(
      `SELECT m.id, m.qty_delta, m.kind, m.location, m.unit_cost, m.comment, m.created_at, m.sale_id,
              COALESCE(NULLIF(u.full_name, ''), u.username) AS created_by
       FROM stock_moves m LEFT JOIN users u ON u.id = m.created_by
       WHERE m.product_id = $1 ORDER BY m.created_at DESC LIMIT 100`,
      [id],
    );
    res.json(
      rows.map((r) => ({
        id: r.id,
        qtyDelta: r.qty_delta,
        kind: r.kind,
        location: r.location,
        unitCost: r.unit_cost,
        comment: r.comment,
        createdAt: r.created_at,
        saleId: r.sale_id,
        createdBy: r.created_by,
      })),
    );
  }),
);
