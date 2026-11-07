import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { can, requirePerm } from '../../middleware/auth.js';
import { withTx } from '../../lib/db.js';
import { audit } from '../../lib/audit.js';
import { getSettings } from '../../lib/settings.js';
import { PRODUCT_COLS, UNITS, assertBarcodeFree, optionsByProduct, productView, type ProductOption } from './model.js';

export const catalogRouter = Router();

// Список товаров: без права управлять баром — только активные
catalogRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const onlyActive = !can(req.user, 'bar.manage');
    const [{ rows }, opts] = await Promise.all([
      query(`SELECT ${PRODUCT_COLS} FROM products ${onlyActive ? 'WHERE is_active' : ''} ORDER BY sort_order, name`),
      req.user!.modules.includes('cafe') ? optionsByProduct(pool) : Promise.resolve(new Map<number, ProductOption[]>()),
    ]);
    res.json(rows.map((r) => ({ ...productView(r), options: opts.get(r.id as number) ?? [] })));
  }),
);

/**
 * Варианты и добавки блюда (кафе): список целиком заменяет прежний.
 * «Один из группы» (размер, мясо) — гость выбирает ровно один; «Добавка» — по желанию, можно несколько.
 */
catalogRouter.put(
  '/:id(\\d+)/options',
  requirePerm('bar.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(
      z.object({
        options: z
          .array(
            z.object({
              kind: z.enum(['one', 'add']),
              group: z.string().trim().max(40).optional().default(''),
              name: z.string().trim().min(1, 'Укажите название варианта').max(60),
              priceDelta: z.number().int().min(-10_000_000).max(10_000_000).optional().default(0),
            }),
          )
          .max(40, 'Не больше 40 вариантов у блюда'),
      }),
      req.body,
    );
    for (const o of b.options) {
      if (o.kind === 'one' && !o.group) throw new HttpError(400, `«${o.name}»: укажите группу выбора (например, «Размер»)`, 'VALIDATION', 'options');
    }
    const groups = new Map<string, number>();
    for (const o of b.options.filter((x) => x.kind === 'one')) groups.set(o.group, (groups.get(o.group) ?? 0) + 1);
    for (const [g, n] of groups) if (n < 2) throw new HttpError(400, `В группе «${g}» нужно хотя бы два варианта на выбор`, 'VALIDATION', 'options');
    await withTx(async (client) => {
      const p = await client.query('SELECT 1 FROM products WHERE id = $1', [id]);
      if (!p.rowCount) throw new HttpError(404, 'Товар не найден');
      // Старые варианты не удаляем, а скрываем: в прошлых заказах остались их названия
      await client.query('UPDATE product_options SET is_active = FALSE WHERE product_id = $1', [id]);
      for (const [i, o] of b.options.entries()) {
        await client.query(
          'INSERT INTO product_options (product_id, kind, group_name, name, price_delta, sort_order) VALUES ($1, $2, $3, $4, $5, $6)',
          [id, o.kind, o.kind === 'one' ? o.group : '', o.name, o.priceDelta, i],
        );
      }
      await audit(client, req.user!.id, 'product.options', 'product', id, null, { options: b.options });
    });
    res.json({ options: (await optionsByProduct(pool)).get(id) ?? [] });
  }),
);

// Быстрый POS: закреплённые + самые продаваемые за 7 дней
catalogRouter.get(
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
  // На вес: цена и себестоимость за кг, остатки (начальный, порог) — в граммах
  byWeight: z.boolean().optional().default(false),
  // Начальный остаток — только при создании; дальше через приход/списание/инвентаризацию
  stockQty: z.number().int().min(0).optional(),
});

catalogRouter.post(
  '/',
  requirePerm('bar.manage'),
  asyncHandler(async (req, res) => {
    const d = parseBody(productSchema, req.body);
    if (d.byWeight) d.unit = 'kg';
    const id = await withTx(async (client) => {
      if (d.isActive) await assertBarcodeFree(client, d.barcode);
      // Начальный остаток при отдельном складе — на склад; на бар его потом выдают
      const loc = (await getSettings(client)).separateWarehouse ? 'warehouse' : 'bar';
      const { rows } = await client.query<{ id: number }>(
        `INSERT INTO products (name, price, category, is_active, sort_order, cost_price,
                               low_stock_threshold, unit, track_stock, barcode, is_pinned, stock_qty, warehouse_qty, by_weight)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
        [d.name, d.price, d.category, d.isActive, d.sortOrder, d.costPrice, d.lowStockThreshold, d.unit,
         d.trackStock, d.barcode, d.isPinned, loc === 'bar' ? d.stockQty ?? 0 : 0, loc === 'warehouse' ? d.stockQty ?? 0 : 0, d.byWeight],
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

catalogRouter.put(
  '/:id(\\d+)',
  requirePerm('bar.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const d = parseBody(productSchema, req.body);
    if (d.byWeight) d.unit = 'kg';
    const old = await query<{ price: number; cost_price: number; by_weight: boolean }>('SELECT price, cost_price, by_weight FROM products WHERE id = $1', [id]);
    if (!old.rows[0]) throw new HttpError(404, 'Товар не найден');
    if (d.isActive) await assertBarcodeFree(pool, d.barcode, id);
    await withTx(async (client) => {
      await client.query(
        `UPDATE products SET name = $1, price = $2, category = $3, is_active = $4, sort_order = $5,
                cost_price = $6, low_stock_threshold = $7, unit = $8, track_stock = $9, barcode = $10, is_pinned = $11, by_weight = $13
         WHERE id = $12`,
        [d.name, d.price, d.category, d.isActive, d.sortOrder, d.costPrice, d.lowStockThreshold, d.unit,
         d.trackStock, d.barcode, d.isPinned, id, d.byWeight],
      );
      // Перевели на вес или обратно: остатки пересчитываем — килограммы в граммы и наоборот.
      // Порог «мало» приходит из формы уже в новых единицах.
      if (old.rows[0].by_weight !== d.byWeight) {
        const k = d.byWeight ? '* 1000' : '/ 1000.0';
        await client.query(`UPDATE products SET stock_qty = ROUND(stock_qty ${k}), warehouse_qty = ROUND(warehouse_qty ${k}) WHERE id = $1`, [id]);
        await audit(client, req.user!.id, 'product.by_weight', 'product', id, { byWeight: old.rows[0].by_weight }, { byWeight: d.byWeight });
      }
    });
    if (old.rows[0].price !== d.price || old.rows[0].cost_price !== d.costPrice) {
      await audit(pool, req.user!.id, 'product.price_change', 'product', id,
        { price: old.rows[0].price, costPrice: old.rows[0].cost_price }, { price: d.price, costPrice: d.costPrice });
    }
    res.json({ ok: true });
  }),
);

catalogRouter.delete(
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
