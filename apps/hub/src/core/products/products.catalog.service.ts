import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { can } from '../../middleware/auth.js';
import { withTx } from '../lib/db.js';
import { audit } from '../lib/audit.js';
import { getSettings } from '../lib/settings.js';
import { PRODUCT_COLS, assertBarcodeFree, optionsByProduct, productView, type ProductOption } from './products.model.js';
import { setProductOptionsSchema, productSchema } from './products.catalog.schema.js';
import { recipesByProduct } from './products.recipe.service.js';
import { groupPrices, pushProductToGroup } from './products.group.js';
import type { AuthUser } from '../../middleware/auth.js';

/** Себестоимость и закупочные цены видят те, кто ведёт товары, склад и отчёты; официант, кассир и повар — только цену продажи */
export const seesProductCost = (user: AuthUser) => can(user, 'bar.manage') || can(user, 'reports.view') || can(user, 'shop.manage');

export async function listProducts(user: AuthUser) {
  const onlyActive = !can(user, 'bar.manage');
  const [{ rows }, opts, recipes, prices] = await Promise.all([
    query(`SELECT ${PRODUCT_COLS} FROM products ${onlyActive ? 'WHERE is_active' : ''} ORDER BY sort_order, name`),
    user.modules.includes('cafe') ? optionsByProduct(pool) : Promise.resolve(new Map<number, ProductOption[]>()),
    recipesByProduct(pool),
    groupPrices(),
  ]);
  const seesCost = seesProductCost(user);
  return rows.map((r) => {
    const recipe = recipes.get(r.id as number);
    // Блюдо по техкарте: себестоимость — из продуктов, своего остатка нет
    const shownRecipe = recipe && !seesCost ? { cost: 0, items: recipe.items.map((i) => ({ ...i, costPrice: 0 })) } : (recipe ?? null);
    return {
      ...productView(r),
      groupPrice: r.card_id ? (prices.get(r.card_id as number) ?? null) : null,
      options: opts.get(r.id as number) ?? [],
      recipe: shownRecipe,
      ...(recipe ? { costPrice: shownRecipe!.cost } : {}),
      ...(seesCost ? {} : { costPrice: 0 }),
    };
  });
}

export async function setProductOptions(id: number, b: z.infer<typeof setProductOptionsSchema>, userId: number) {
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
    await audit(client, userId, 'product.options', 'product', id, null, { options: b.options });
  });
  return ({ options: (await optionsByProduct(pool)).get(id) ?? [] });
}

/** Быстрые товары кассы; себестоимость — только тем, кто видит её и в списке товаров */
export async function topProducts(limit: number, seesCost: boolean) {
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
     WHERE p.is_active AND p.for_sale
     ORDER BY p.is_pinned DESC, COALESCE(t.qty, 0) DESC, p.sort_order, p.name
     LIMIT $1`,
    [limit],
  );
  return rows.map((r) => ({ ...productView(r), ...(seesCost ? {} : { costPrice: 0 }) }));
}

export async function createProduct(d: z.infer<typeof productSchema>, userId: number) {
  if (d.byWeight) d.unit = 'kg';
  const id = await withTx(async (client) => {
    if (d.isActive) await assertBarcodeFree(client, d.barcode);
    // Начальный остаток при отдельном складе — на склад; на бар его потом выдают
    const loc = (await getSettings(client)).separateWarehouse ? 'warehouse' : 'bar';
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO products (name, price, category, is_active, sort_order, cost_price,
                             low_stock_threshold, unit, track_stock, barcode, ikpu, is_pinned, stock_qty, warehouse_qty, by_weight, for_sale)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id`,
      [d.name, d.price, d.category, d.isActive, d.sortOrder, d.costPrice, d.lowStockThreshold, d.unit,
       d.trackStock, d.barcode, d.ikpu, d.isPinned, loc === 'bar' ? d.stockQty ?? 0 : 0, loc === 'warehouse' ? d.stockQty ?? 0 : 0, d.byWeight, d.forSale],
    );
    if (d.stockQty) {
      await client.query(
        `INSERT INTO stock_moves (product_id, qty_delta, kind, location, unit_cost, comment, created_by)
         VALUES ($1, $2, 'in', $3, $4, 'Начальный остаток', $5)`,
        [rows[0].id, d.stockQty, loc, d.costPrice, userId],
      );
    }
    return rows[0].id;
  });
  // Общий каталог группы: новый товар появляется у всех бизнесов группы
  await pushProductToGroup(pool, id, d.ownPrice);
  return ({ id });
}

export async function updateProduct(id: number, d: z.infer<typeof productSchema>, userId: number) {
  if (d.byWeight) d.unit = 'kg';
  const old = await query<{ price: number; cost_price: number; by_weight: boolean }>('SELECT price, cost_price, by_weight FROM products WHERE id = $1', [id]);
  if (!old.rows[0]) throw new HttpError(404, 'Товар не найден');
  if (d.isActive) await assertBarcodeFree(pool, d.barcode, id);
  if (d.byWeight && !old.rows[0].by_weight) {
    const rec = await query('SELECT 1 FROM product_recipe_items WHERE product_id = $1 LIMIT 1', [id]);
    if (rec.rowCount) throw new HttpError(400, 'У блюда есть техкарта на порцию — на вес его не перевести', 'VALIDATION', 'byWeight');
  }
  await withTx(async (client) => {
    await client.query(
      `UPDATE products SET name = $1, price = $2, category = $3, is_active = $4, sort_order = $5,
              cost_price = $6, low_stock_threshold = $7, unit = $8, track_stock = $9, barcode = $10, ikpu = $11, is_pinned = $12, by_weight = $14,
              for_sale = $15
       WHERE id = $13`,
      [d.name, d.price, d.category, d.isActive, d.sortOrder, d.costPrice, d.lowStockThreshold, d.unit,
       d.trackStock, d.barcode, d.ikpu, d.isPinned, id, d.byWeight, d.forSale],
    );
    await client.query('UPDATE products SET track_stock = FALSE WHERE id = $1 AND EXISTS (SELECT 1 FROM product_recipe_items WHERE product_id = $1)', [id]);
    // Перевели на вес или обратно: остатки пересчитываем — килограммы в граммы и наоборот.
    // Порог «мало» приходит из формы уже в новых единицах.
    if (old.rows[0].by_weight !== d.byWeight) {
      const k = d.byWeight ? '* 1000' : '/ 1000.0';
      await client.query(`UPDATE products SET stock_qty = ROUND(stock_qty ${k}), warehouse_qty = ROUND(warehouse_qty ${k}) WHERE id = $1`, [id]);
      await audit(client, userId, 'product.by_weight', 'product', id, { byWeight: old.rows[0].by_weight }, { byWeight: d.byWeight });
    }
  });
  // Общий каталог группы: карточка группы и остальные бизнесы получают изменения
  await pushProductToGroup(pool, id, d.ownPrice);
  if (old.rows[0].price !== d.price || old.rows[0].cost_price !== d.costPrice) {
    await audit(pool, userId, 'product.price_change', 'product', id,
      { price: old.rows[0].price, costPrice: old.rows[0].cost_price }, { price: d.price, costPrice: d.costPrice });
  }
  return ({ ok: true });
}

export async function removeProduct(id: number) {
  // Если товар уже продавался — не удаляем физически, а скрываем (история должна остаться)
  const used = await query(
    `SELECT 1 FROM sale_items WHERE product_id = $1
     UNION ALL SELECT 1 FROM stock_moves WHERE product_id = $1
     UNION ALL SELECT 1 FROM product_recipe_items WHERE ingredient_id = $1
     UNION ALL SELECT 1 FROM service_materials WHERE ingredient_id = $1 LIMIT 1`,
    [id],
  );
  // Товар общего каталога группы не удаляем, а скрываем в этом бизнесе — иначе он вернётся при сверке каталога
  const linked = await query('SELECT 1 FROM products WHERE id = $1 AND card_id IS NOT NULL', [id]);
  if (used.rowCount || linked.rowCount) {
    await query('UPDATE products SET is_active = FALSE WHERE id = $1', [id]);
    return ({ ok: true, hidden: true });
  }
  // Товар мог попасть и в другие записи (ревизия, партия, заказ поставщику, заказы отраслей): ядро их не перечисляет —
  // база сама не даст удалить такой товар (внешний ключ), тогда он тоже скрывается
  const deleted = await withTx(async (c) => {
    await c.query('SAVEPOINT del');
    try {
      await c.query('DELETE FROM product_recipe_items WHERE product_id = $1', [id]);
      await c.query('DELETE FROM product_options WHERE product_id = $1', [id]);
      return (await c.query('DELETE FROM products WHERE id = $1', [id])).rowCount;
    } catch (e) {
      if ((e as { code?: string }).code !== '23503') throw e;
      await c.query('ROLLBACK TO SAVEPOINT del');
      await c.query('UPDATE products SET is_active = FALSE WHERE id = $1', [id]);
      return 'hidden' as const;
    }
  });
  if (deleted === 'hidden') return ({ ok: true, hidden: true });
  if (!deleted) throw new HttpError(404, 'Товар не найден');
  return ({ ok: true, hidden: false });
}
