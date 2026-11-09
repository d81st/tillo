import { z } from 'zod';
import { query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { withTx, num, type Db } from '../../core/db.js';
import { audit } from '../../core/audit.js';
import { getSettings } from '../../core/settings.js';
import { lineAmount } from './products.model.js';
import type { countItemSchema, startCountSchema } from './products.count.schema.js';

type Loc = 'bar' | 'warehouse';
const qtyCol = (loc: Loc) => (loc === 'bar' ? 'stock_qty' : 'warehouse_qty');

function countView(r: Record<string, unknown>) {
  return {
    id: r.id as number,
    status: r.status as 'open' | 'done' | 'cancelled',
    location: r.location as Loc,
    category: r.category as string,
    note: r.note as string,
    createdAt: r.created_at as Date,
    createdBy: (r.created_by_name as string | null) ?? null,
    closedAt: (r.closed_at as Date | null) ?? null,
    closedBy: (r.closed_by_name as string | null) ?? null,
    itemsTotal: Number(r.items_total ?? 0),
    countedItems: r.status === 'open' ? Number(r.counted_now ?? 0) : (r.counted_items as number),
    changedItems: r.changed_items as number,
    shortageCost: num(r.shortage_cost),
    surplusCost: num(r.surplus_cost),
  };
}

const COUNT_SELECT = `
  SELECT c.*, COALESCE(NULLIF(cu.full_name, ''), cu.username) AS created_by_name,
         COALESCE(NULLIF(xu.full_name, ''), xu.username) AS closed_by_name,
         (SELECT COUNT(*) FROM stock_count_items i WHERE i.count_id = c.id)::int AS items_total,
         (SELECT COUNT(*) FROM stock_count_items i WHERE i.count_id = c.id AND i.counted_qty IS NOT NULL)::int AS counted_now
  FROM stock_counts c
  LEFT JOIN users cu ON cu.id = c.created_by
  LEFT JOIN users xu ON xu.id = c.closed_by`;

export async function listCounts() {
  const { rows } = await query(`${COUNT_SELECT} ORDER BY (c.status = 'open') DESC, c.created_at DESC LIMIT 30`);
  return rows.map(countView);
}

async function lockCount(db: Db, id: number) {
  const { rows } = await db.query<{ id: number; status: string; location: Loc }>('SELECT id, status, location FROM stock_counts WHERE id = $1 FOR UPDATE', [id]);
  if (!rows[0]) throw new HttpError(404, 'Ревизия не найдена');
  return rows[0];
}

/**
 * Начать ревизию: в неё попадают товары на учёте остатка (без блюд по техкартам) — видимые или с ненулевым остатком.
 * На одном месте (бар / склад) открытой может быть одна ревизия.
 */
export async function startCount(d: z.infer<typeof startCountSchema>, userId: number) {
  const id = await withTx(async (client) => {
    const { separateWarehouse } = await getSettings(client);
    const loc: Loc = separateWarehouse ? d.location : 'bar';
    const open = await client.query('SELECT id FROM stock_counts WHERE status = $1 AND location = $2', ['open', loc]);
    if (open.rowCount) throw new HttpError(409, `Ревизия ${loc === 'bar' ? 'бара' : 'склада'} уже идёт — продолжите её или отмените`, 'COUNT_OPEN');
    const col = qtyCol(loc);
    const items = await client.query<{ id: number }>(
      `SELECT p.id FROM products p
       WHERE p.track_stock AND (p.is_active OR p.${col} <> 0)
         AND NOT EXISTS (SELECT 1 FROM product_recipe_items r WHERE r.product_id = p.id)
         AND ($1 = '' OR p.category = $1)
       ORDER BY p.category, p.sort_order, p.name`,
      [d.category],
    );
    if (!items.rowCount) throw new HttpError(400, d.category ? `В категории «${d.category}» нет товаров на учёте остатка` : 'Нет товаров на учёте остатка', 'EMPTY');
    const c = await client.query<{ id: number }>(
      'INSERT INTO stock_counts (location, category, note, created_by) VALUES ($1, $2, $3, $4) RETURNING id',
      [loc, d.category, d.note, userId],
    );
    for (const it of items.rows) {
      await client.query('INSERT INTO stock_count_items (count_id, product_id) VALUES ($1, $2)', [c.rows[0].id, it.id]);
    }
    await audit(client, userId, 'stock.count_start', 'stock_count', c.rows[0].id, null, { location: loc, category: d.category, items: items.rowCount });
    return c.rows[0].id;
  });
  return getCount(id);
}

/** Ревизия с товарами: остаток в системе сейчас, что ожидалось в момент подсчёта, что насчитали */
export async function getCount(id: number) {
  const c = await query(`${COUNT_SELECT} WHERE c.id = $1`, [id]);
  if (!c.rows[0]) throw new HttpError(404, 'Ревизия не найдена');
  const head = countView(c.rows[0]);
  const col = qtyCol(head.location);
  const { rows } = await query<{
    product_id: number; name: string; category: string; barcode: string; unit: string; by_weight: boolean; cost_price: number;
    system_qty: number; expected_qty: number | null; counted_qty: number | null; counted_at: Date | null; counted_by: string | null;
    delta: number | null; unit_cost: number | null;
  }>(
    `SELECT i.product_id, p.name, p.category, p.barcode, p.unit, p.by_weight, p.cost_price, p.${col} AS system_qty,
            i.expected_qty, i.counted_qty, i.counted_at, COALESCE(NULLIF(u.full_name, ''), u.username) AS counted_by,
            i.delta, i.unit_cost
     FROM stock_count_items i
     JOIN products p ON p.id = i.product_id
     LEFT JOIN users u ON u.id = i.counted_by
     WHERE i.count_id = $1
     ORDER BY p.category, p.sort_order, p.name`,
    [id],
  );
  return {
    ...head,
    items: rows.map((r) => ({
      productId: r.product_id,
      name: r.name,
      category: r.category,
      barcode: r.barcode,
      unit: r.unit,
      byWeight: r.by_weight,
      costPrice: r.unit_cost ?? r.cost_price,
      systemQty: r.system_qty,
      expectedQty: r.expected_qty,
      countedQty: r.counted_qty,
      countedAt: r.counted_at,
      countedBy: r.counted_by,
      delta: r.delta,
    })),
  };
}

/** Отметить, сколько насчитали. Остаток системы запоминается сейчас — продажи после подсчёта итог не исказят */
export async function setCountItem(id: number, productId: number, d: z.infer<typeof countItemSchema>, userId: number) {
  return withTx(async (client) => {
    const c = await lockCount(client, id);
    if (c.status !== 'open') throw new HttpError(409, 'Ревизия уже проведена или отменена', 'NOT_OPEN');
    const p = await client.query<{ qty: number }>(`SELECT ${qtyCol(c.location)} AS qty FROM products WHERE id = $1`, [productId]);
    if (!p.rows[0]) throw new HttpError(404, 'Товар не найден');
    const r = await client.query(
      `UPDATE stock_count_items SET counted_qty = $1, expected_qty = CASE WHEN $1::int IS NULL THEN NULL ELSE $2::int END,
              counted_by = CASE WHEN $1::int IS NULL THEN NULL ELSE $3::int END, counted_at = CASE WHEN $1::int IS NULL THEN NULL ELSE now() END
       WHERE count_id = $4 AND product_id = $5`,
      [d.countedQty, p.rows[0].qty, userId, id, productId],
    );
    if (!r.rowCount) throw new HttpError(404, 'Этого товара нет в ревизии', 'VALIDATION', 'productId');
    return { productId, countedQty: d.countedQty, expectedQty: d.countedQty === null ? null : p.rows[0].qty };
  });
}

/**
 * Провести ревизию: каждый посчитанный товар получает остаток «текущий + (посчитано − ожидалось)».
 * Непосчитанные не трогаем. Расхождения — движения 'revision' и сумма недостачи / излишка по цене закупки.
 */
export async function finishCount(id: number, userId: number) {
  const summary = await withTx(async (client) => {
    const c = await lockCount(client, id);
    if (c.status !== 'open') throw new HttpError(409, 'Ревизия уже проведена или отменена', 'NOT_OPEN');
    const col = qtyCol(c.location);
    const items = await client.query<{ product_id: number; expected_qty: number; counted_qty: number; name: string; cost_price: number; by_weight: boolean }>(
      `SELECT i.product_id, i.expected_qty, i.counted_qty, p.name, p.cost_price, p.by_weight
       FROM stock_count_items i JOIN products p ON p.id = i.product_id
       WHERE i.count_id = $1 AND i.counted_qty IS NOT NULL
       ORDER BY i.product_id FOR UPDATE OF p`,
      [id],
    );
    if (!items.rowCount) throw new HttpError(400, 'Ничего не посчитано — отметьте хотя бы один товар', 'EMPTY');
    let shortage = 0;
    let surplus = 0;
    let changed = 0;
    for (const it of items.rows) {
      const delta = it.counted_qty - it.expected_qty;
      await client.query('UPDATE stock_count_items SET delta = $1, unit_cost = $2 WHERE count_id = $3 AND product_id = $4', [delta, it.cost_price, id, it.product_id]);
      if (delta === 0) continue;
      changed++;
      // На вес: разница в граммах, цена закупки за кг
      if (delta < 0) shortage += lineAmount(it.cost_price, -delta, it.by_weight);
      else surplus += lineAmount(it.cost_price, delta, it.by_weight);
      await client.query(`UPDATE products SET ${col} = ${col} + $1 WHERE id = $2`, [delta, it.product_id]);
      await client.query(
        `INSERT INTO stock_moves (product_id, qty_delta, kind, location, unit_cost, comment, created_by, count_id)
         VALUES ($1, $2, 'revision', $3, $4, $5, $6, $7)`,
        [it.product_id, delta, c.location, it.cost_price, `Ревизия №${id}`, userId, id],
      );
    }
    await client.query(
      `UPDATE stock_counts SET status = 'done', closed_by = $1, closed_at = now(), counted_items = $2, changed_items = $3,
              shortage_cost = $4, surplus_cost = $5 WHERE id = $6`,
      [userId, items.rowCount, changed, shortage, surplus, id],
    );
    await audit(client, userId, 'stock.count_finish', 'stock_count', id, null, { counted: items.rowCount, changed, shortage, surplus });
    return { counted: items.rowCount, changed, shortage, surplus };
  });
  return { ...(await getCount(id)), summary };
}

export async function cancelCount(id: number, userId: number) {
  await withTx(async (client) => {
    const c = await lockCount(client, id);
    if (c.status !== 'open') throw new HttpError(409, 'Ревизия уже проведена или отменена', 'NOT_OPEN');
    await client.query(`UPDATE stock_counts SET status = 'cancelled', closed_by = $1, closed_at = now() WHERE id = $2`, [userId, id]);
    await audit(client, userId, 'stock.count_cancel', 'stock_count', id, null, null);
  });
  return getCount(id);
}
