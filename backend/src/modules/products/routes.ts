import { Router } from 'express';
import { requireModule } from '../../lib/modules.js';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, can, requirePerm } from '../../middleware/auth.js';
import { withTx } from '../../lib/db.js';
import { audit } from '../../lib/audit.js';
import { getSettings } from '../../lib/settings.js';
import { getOpenShift } from '../../lib/shift.js';
import type { Db } from '../../lib/db.js';
import { findOrCreateSupplier, paySupplier } from '../suppliers/routes.js';

export const productsRouter = Router();
productsRouter.use(authRequired, requireModule('bar'));

/** Владелец задаёт цены и справочник, но товар не двигает: приход, списание и пересчёт делают сотрудники */
function ownerHandsOff(req: import('express').Request, _res: import('express').Response, next: import('express').NextFunction) {
  if (req.user?.role === 'owner') {
    next(new HttpError(403, 'Приход, списание и пересчёт товара делают администратор и кассиры — владелец смотрит их в истории и аудите', 'OWNER_HANDS_OFF'));
    return;
  }
  next();
}

export const UNITS = ['pcs', 'l', 'kg', 'portion'] as const;

/** Количество для сообщений: «3» или «1,25 кг» */
export function qtyText(qty: number, byWeight: boolean): string {
  return byWeight ? `${(qty / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 3 })} кг` : String(qty);
}

/** Сумма строки: штуки × цена или граммы × цена за кг / 1000 (до сума) */
export function lineAmount(price: number, qty: number, byWeight: boolean): number {
  return byWeight ? Math.round((price * qty) / 1000) : price * qty;
}

/** Штрихкод уже у другого продаваемого товара — понятная ошибка под полем вместо сбоя базы */
async function assertBarcodeFree(db: Db, barcode: string, exceptId?: number) {
  if (!barcode) return;
  const { rows } = await db.query<{ name: string }>(
    'SELECT name FROM products WHERE barcode = $1 AND is_active AND ($2::int IS NULL OR id <> $2) LIMIT 1',
    [barcode, exceptId ?? null],
  );
  if (rows[0]) throw new HttpError(409, `Этот штрихкод уже у товара «${rows[0].name}»`, 'DUPLICATE', 'barcode');
}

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
    // На вес: цена за кг, остаток в граммах
    byWeight: !!r.by_weight,
    trackStock: r.track_stock,
    barcode: r.barcode,
    isPinned: r.is_pinned,
    lowStock: !!r.track_stock && stock <= threshold,
    outOfStock: !!r.track_stock && stock <= 0,
  };
}

const PRODUCT_COLS = `id, name, price, category, is_active, sort_order, cost_price, stock_qty, warehouse_qty,
  low_stock_threshold, unit, track_stock, barcode, is_pinned, by_weight`;

export interface ProductOption {
  id: number;
  kind: 'one' | 'add';
  group: string;
  name: string;
  priceDelta: number;
}

/** Варианты и добавки блюд (кафе) — одним запросом для всего меню */
async function optionsByProduct(db: Db): Promise<Map<number, ProductOption[]>> {
  const { rows } = await db.query<{ id: number; product_id: number; kind: 'one' | 'add'; group_name: string; name: string; price_delta: number }>(
    'SELECT id, product_id, kind, group_name, name, price_delta FROM product_options WHERE is_active ORDER BY product_id, sort_order, id',
  );
  const out = new Map<number, ProductOption[]>();
  for (const r of rows) {
    const list = out.get(r.product_id) ?? [];
    list.push({ id: r.id, kind: r.kind, group: r.group_name, name: r.name, priceDelta: r.price_delta });
    out.set(r.product_id, list);
  }
  return out;
}

// Список товаров: без права управлять баром — только активные
productsRouter.get(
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
productsRouter.put(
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
  // На вес: цена и себестоимость за кг, остатки (начальный, порог) — в граммах
  byWeight: z.boolean().optional().default(false),
  // Начальный остаток — только при создании; дальше через приход/списание/инвентаризацию
  stockQty: z.number().int().min(0).optional(),
});

productsRouter.post(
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

productsRouter.put(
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
  ownerHandsOff,
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const d = parseBody(
      z.object({
        kind: z.enum(['in', 'writeoff', 'inventory', 'to_bar', 'to_warehouse']),
        // Штуки или граммы (товар на вес): 10 000 000 г = 10 т
        qty: z.number().int().min(0).max(10_000_000),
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

/* ============================== Приход от поставщика ============================== */

/**
 * Приход товара документом: поставщик и позиции с количеством и закупочной ценой.
 * Остаток растёт (при отдельном складе — на складе), закупочная цена товара обновляется.
 * Оплатили поставщику сразу — это расход «Закупка» (наличные — из кассы открытой смены).
 */
productsRouter.post(
  '/receipts',
  requirePerm('bar.sell', 'bar.manage'),
  ownerHandsOff,
  asyncHandler(async (req, res) => {
    const d = parseBody(
      z.object({
        supplier: z.string().trim().max(80).optional().default(''),
        // Поставщик из справочника; иначе — по названию (найдём или заведём)
        supplierId: z.number().int().positive().optional(),
        items: z
          .array(
            z.object({
              productId: z.number().int(),
              // Штуки или граммы (товар на вес); цена — за штуку или за кг
              qty: z.number().int().min(1, 'Количество — от 1').max(10_000_000),
              unitCost: z.number().int().min(0).max(1_000_000_000),
            }),
          )
          .min(1, 'Добавьте хотя бы один товар')
          .max(200, 'Не больше 200 позиций'),
        paidMethod: z.enum(['cash', 'card']).nullable().optional().default(null),
        // Оплачено сейчас (частично); без суммы при выбранной оплате — весь приход. Остаток — долг поставщику
        paidAmount: z.number().int().min(0).optional(),
        comment: z.string().trim().max(300).optional().default(''),
      }),
      req.body,
      'Проверьте позиции прихода',
    );
    const user = req.user!;
    if (d.paidMethod && !(can(user, 'expenses.manage') && user.modules.includes('expenses'))) {
      throw new HttpError(403, 'Оплату поставщику проводит сотрудник с правом на расходы. Сохраните приход без оплаты.', 'FORBIDDEN', 'paidMethod');
    }
    if (new Set(d.items.map((i) => i.productId)).size !== d.items.length) {
      throw new HttpError(400, 'Товар указан дважды — сложите количество в одну строку', 'VALIDATION', 'items');
    }
    const result = await withTx(async (client) => {
      const { separateWarehouse } = await getSettings(client);
      const loc = separateWarehouse ? 'warehouse' : 'bar';
      // Товар на вес: количество в граммах, цена за кг
      const weighted = new Set(
        (await client.query<{ id: number }>('SELECT id FROM products WHERE id = ANY($1::int[]) AND by_weight', [d.items.map((i) => i.productId)])).rows.map((r) => r.id),
      );
      const total = d.items.reduce((s, i) => s + lineAmount(i.unitCost, i.qty, weighted.has(i.productId)), 0);
      const shift = await getOpenShift(client);
      // Поставщик: из справочника или по названию
      let supplier: { id: number; name: string } | null = null;
      if (d.supplierId) {
        supplier = (await client.query<{ id: number; name: string }>('SELECT id, name FROM suppliers WHERE id = $1', [d.supplierId])).rows[0] ?? null;
        if (!supplier) throw new HttpError(400, 'Поставщик не найден', 'VALIDATION', 'supplier');
      } else if (d.supplier) {
        supplier = await findOrCreateSupplier(client, d.supplier);
      }
      const paid = d.paidMethod ? Math.min(d.paidAmount ?? total, total) : 0;
      if (d.paidMethod && d.paidAmount !== undefined && d.paidAmount > total) {
        throw new HttpError(400, 'Оплачено больше суммы прихода', 'VALIDATION', 'paidAmount');
      }
      // Долг поставщику ведётся, только если поставщик указан; приход без поставщика и без оплаты — просто товар на склад
      if (d.paidMethod === 'cash' && paid > 0 && !shift) throw new HttpError(400, 'Смена не открыта — оплатить из кассы нельзя', 'NO_SHIFT', 'paidMethod');
      const r = await client.query<{ id: number }>(
        `INSERT INTO stock_receipts (supplier, supplier_id, total, items_count, paid_method, comment, shift_id, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [supplier?.name ?? d.supplier, supplier?.id ?? null, total, d.items.length, paid > 0 ? d.paidMethod : null, d.comment, shift?.id ?? null, user.id],
      );
      const receiptId = r.rows[0].id;
      let expenseId: number | null = null;
      if (paid > 0 && d.paidMethod) {
        if (supplier) {
          expenseId = (await paySupplier(client, { supplierId: supplier.id, supplierName: supplier.name, amount: paid, method: d.paidMethod, receiptId, note: `приход #${receiptId}`, user })).expenseId;
        } else {
          const e = await client.query<{ id: number }>(
            `INSERT INTO expenses (amount, category, payment_method, comment, shift_id, created_by)
             VALUES ($1, 'purchase', $2, $3, $4, $5) RETURNING id`,
            [paid, d.paidMethod, `Приход: ${d.items.length} поз.`, shift?.id ?? null, user.id],
          );
          expenseId = e.rows[0].id;
        }
        await client.query('UPDATE stock_receipts SET expense_id = $1 WHERE id = $2', [expenseId, receiptId]);
      }
      for (const i of d.items) {
        const upd = await client.query(
          `UPDATE products SET ${loc === 'bar' ? 'stock_qty = stock_qty' : 'warehouse_qty = warehouse_qty'} + $1,
                  track_stock = TRUE, cost_price = $2
           WHERE id = $3 AND is_active`,
          [i.qty, i.unitCost, i.productId],
        );
        if (!upd.rowCount) throw new HttpError(400, 'Товар не найден или скрыт', 'VALIDATION', 'items');
        await client.query(
          `INSERT INTO stock_moves (product_id, qty_delta, kind, location, unit_cost, comment, created_by, receipt_id, shift_id)
           VALUES ($1, $2, 'in', $3, $4, $5, $6, $7, $8)`,
          [i.productId, i.qty, loc, i.unitCost, supplier ? `Приход от «${supplier.name}»` : 'Приход', user.id, receiptId, shift?.id ?? null],
        );
      }
      await audit(client, user.id, 'stock.receipt', 'receipt', receiptId, null, { supplier: supplier?.name ?? '', total, items: d.items.length, paid, method: d.paidMethod });
      return { id: receiptId, total, itemsCount: d.items.length, expenseId, paid, debt: total - paid, supplierId: supplier?.id ?? null };
    });
    res.status(201).json(result);
  }),
);

// Последние приходы: поставщик, сумма, позиции
productsRouter.get(
  '/receipts',
  requirePerm('bar.sell', 'bar.manage'),
  asyncHandler(async (_req, res) => {
    const { rows } = await query(
      `SELECT r.id, r.supplier, r.supplier_id, r.total, r.items_count, r.paid_method, r.comment, r.created_at,
              COALESCE((SELECT SUM(sp.amount) FROM supplier_payments sp LEFT JOIN expenses e ON e.id = sp.expense_id
                        WHERE sp.receipt_id = r.id AND (e.id IS NULL OR e.deleted_at IS NULL)), 0) AS paid_now,
              COALESCE(NULLIF(u.full_name, ''), u.username) AS created_by,
              COALESCE((SELECT json_agg(json_build_object('name', p.name, 'qty', m.qty_delta, 'unitCost', m.unit_cost, 'byWeight', p.by_weight) ORDER BY m.id)
                        FROM stock_moves m JOIN products p ON p.id = m.product_id WHERE m.receipt_id = r.id), '[]') AS items
       FROM stock_receipts r LEFT JOIN users u ON u.id = r.created_by
       ORDER BY r.created_at DESC LIMIT 50`,
    );
    res.json(
      rows.map((r) => ({
        id: r.id,
        supplier: r.supplier,
        supplierId: r.supplier_id,
        total: Number(r.total),
        // Оплачено при приходе (без поставщика — по старому признаку)
        paidAtReceipt: r.supplier_id ? Number(r.paid_now) : r.paid_method ? Number(r.total) : 0,
        itemsCount: r.items_count,
        paidMethod: r.paid_method,
        comment: r.comment,
        createdAt: r.created_at,
        createdBy: r.created_by,
        items: r.items,
      })),
    );
  }),
);
