import { HttpError } from '../../middleware/errors.js';
import { qtyText } from './products.model.js';
import { consumeBatches, restoreBatches } from './products.batches.js';
import type { Db } from '../lib/db.js';
import { changed } from '../live/index.js';

/** Продукт техкарты: сколько уходит на одну порцию блюда (в единицах остатка продукта) */
export interface RecipeLine {
  ingredientId: number;
  name: string;
  qty: number;
  byWeight: boolean;
  costPrice: number;
}

/** Товар продажи под блокировкой: цена, остаток и себестоимость одной единицы (у блюда — по техкарте) */
export interface SaleProduct {
  id: number;
  name: string;
  price: number;
  costPrice: number;
  isActive: boolean;
  forSale: boolean;
  trackStock: boolean;
  stockQty: number;
  byWeight: boolean;
  recipe: RecipeLine[];
  /** Себестоимость единицы: у блюда — сумма продуктов, у товара — его цена закупки */
  unitCost: number;
}

/** Себестоимость порции по составу: весовой продукт — граммы × цена за кг / 1000 */
export function recipeCost(recipe: Array<Pick<RecipeLine, 'qty' | 'byWeight' | 'costPrice'>>): number {
  return Math.round(recipe.reduce((s, r) => s + (r.byWeight ? (r.costPrice * r.qty) / 1000 : r.costPrice * r.qty), 0));
}

/**
 * Товары продажи и продукты их техкарт — под блокировкой строк (FOR UPDATE), чтобы две кассы
 * не списали один остаток дважды. Продукты блокируются в том же порядке (по id) — без взаимных ожиданий.
 */
export async function loadForSale(db: Db, ids: number[]): Promise<Map<number, SaleProduct>> {
  const unique = [...new Set(ids)];
  const rec = await db.query<{ product_id: number; ingredient_id: number; qty: number }>(
    'SELECT product_id, ingredient_id, qty FROM product_recipe_items WHERE product_id = ANY($1::int[]) ORDER BY product_id, sort_order, id',
    [unique],
  );
  const all = [...new Set([...unique, ...rec.rows.map((r) => r.ingredient_id)])].sort((a, b) => a - b);
  const prods = await db.query<{
    id: number; name: string; price: number; cost_price: number; is_active: boolean; for_sale: boolean;
    track_stock: boolean; stock_qty: number; by_weight: boolean;
  }>(
    `SELECT id, name, price, cost_price, is_active, for_sale, track_stock, stock_qty, by_weight
     FROM products WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE`,
    [all],
  );
  const row = new Map(prods.rows.map((p) => [p.id, p]));
  const out = new Map<number, SaleProduct>();
  for (const id of unique) {
    const p = row.get(id);
    if (!p) continue;
    const recipe = rec.rows
      .filter((r) => r.product_id === id)
      .map((r) => {
        const g = row.get(r.ingredient_id)!;
        return { ingredientId: g.id, name: g.name, qty: r.qty, byWeight: g.by_weight, costPrice: g.cost_price };
      });
    out.set(id, {
      id: p.id,
      name: p.name,
      price: p.price,
      costPrice: p.cost_price,
      isActive: p.is_active,
      forSale: p.for_sale,
      trackStock: p.track_stock && recipe.length === 0,
      stockQty: p.stock_qty,
      byWeight: p.by_weight,
      recipe,
      unitCost: recipe.length ? recipeCost(recipe) : p.cost_price,
    });
  }
  return out;
}

export interface SellCheck {
  /** «в наличии» или «на баре» (при отдельном складе) */
  where?: string;
  /** Подсказка, когда товара нет совсем: « — выдайте со склада» */
  emptyHint?: string;
  /**
   * Оплата заказа, позиции которого проверили при добавлении (кафе, магазин, мини-бар):
   * скрытое потом блюдо не должно запирать счёт стола — проверяем только остаток
   */
  atPayment?: boolean;
}

/**
 * Можно ли продать: товар есть в каталоге и продаётся, остатка хватает.
 * Блюдо по техкарте не останавливают из-за продуктов: кухня не встаёт, если приход ещё не внесли, —
 * продукт уходит в минус и виден на складе красным.
 */
export function assertSellable(p: SaleProduct | undefined, qty: number, check: SellCheck = {}): asserts p is SaleProduct {
  const { where = 'в наличии', emptyHint = '', atPayment = false } = check;
  if (!p) throw new HttpError(400, atPayment ? 'Товар заказа больше не в каталоге' : 'Товар не найден', 'VALIDATION', 'items');
  if (!atPayment) assertForSale(p);
  if (p.trackStock && p.stockQty < qty) {
    throw new HttpError(409, p.stockQty <= 0 ? `«${p.name}»: ${where} нет${emptyHint}` : `«${p.name}»: ${where} только ${qtyText(p.stockQty, p.byWeight)}`, 'OUT_OF_STOCK');
  }
}

/** Товар можно добавить в чек или заказ: он виден в каталоге и это не сырьё */
export function assertForSale(p: { name: string; isActive: boolean; forSale: boolean }): void {
  if (!p.isActive) throw new HttpError(400, `Товар «${p.name}» недоступен`, 'VALIDATION', 'items');
  if (!p.forSale) throw new HttpError(400, `«${p.name}» — сырьё для техкарт, отдельно не продаётся`, 'VALIDATION', 'items');
}

/** Чей расход: чек (продажа) или визит салона (материалы услуг) */
export interface StockRef {
  saleId?: number | null;
  visitId?: number | null;
}

/**
 * Списать продукты состава на qty порций/услуг. Возвращает себестоимость списанного.
 * Нехватка не останавливает работу: продукт уходит в минус и виден на складе красным.
 */
export async function takeIngredients(db: Db, ref: StockRef, userId: number, recipe: RecipeLine[], qty: number, comment: string): Promise<number> {
  if (recipe.length) changed('products');
  for (const r of recipe) {
    const need = r.qty * qty;
    await db.query('UPDATE products SET stock_qty = stock_qty - $1 WHERE id = $2', [need, r.ingredientId]);
    await consumeBatches(db, r.ingredientId, need, 'bar');
    await db.query(
      `INSERT INTO stock_moves (product_id, qty_delta, kind, sale_id, visit_id, unit_cost, comment, created_by)
       VALUES ($1, $2, 'sale', $3, $4, $5, $6, $7)`,
      [r.ingredientId, -need, ref.saleId ?? null, ref.visitId ?? null, r.costPrice, comment, userId],
    );
  }
  return recipeCost(recipe) * qty;
}

/** Списать со склада проданное: товар — сам, блюдо — продукты по техкарте. Движения привязаны к чеку */
export async function takeStock(db: Db, saleId: number, userId: number, p: SaleProduct, qty: number): Promise<void> {
  if (p.recipe.length) {
    await takeIngredients(db, { saleId }, userId, p.recipe, qty, `Техкарта «${p.name}» × ${qty}`);
    return;
  }
  if (!p.trackStock) return;
  changed('products');
  await db.query('UPDATE products SET stock_qty = stock_qty - $1 WHERE id = $2', [qty, p.id]);
  await consumeBatches(db, p.id, qty, 'bar');
  p.stockQty -= qty;
  await db.query(
    `INSERT INTO stock_moves (product_id, qty_delta, kind, sale_id, unit_cost, created_by) VALUES ($1, $2, 'sale', $3, $4, $5)`,
    [p.id, -qty, saleId, p.costPrice, userId],
  );
}

/**
 * Проверить состав (техкарта блюда или материалы услуги): продукты видимы, без повторов,
 * блюдо со своей техкартой продуктом быть не может. Продукты переводятся на учёт остатка.
 */
export async function assertIngredients(db: Db, items: Array<{ ingredientId: number }>, selfProductId?: number): Promise<void> {
  const ids = items.map((i) => i.ingredientId);
  if (new Set(ids).size !== ids.length) throw new HttpError(400, 'Продукт указан дважды — сложите количество', 'VALIDATION', 'items');
  if (selfProductId !== undefined && ids.includes(selfProductId)) throw new HttpError(400, 'Блюдо не может входить в свою же техкарту', 'VALIDATION', 'items');
  if (!ids.length) return;
  const ing = await db.query<{ id: number; name: string; is_active: boolean; has_recipe: boolean }>(
    `SELECT p.id, p.name, p.is_active, EXISTS (SELECT 1 FROM product_recipe_items r WHERE r.product_id = p.id) AS has_recipe
     FROM products p WHERE p.id = ANY($1::int[])`,
    [ids],
  );
  const byId = new Map(ing.rows.map((r) => [r.id, r]));
  for (const id of ids) {
    const p = byId.get(id);
    if (!p || !p.is_active) throw new HttpError(400, 'Продукт не найден или скрыт — обновите список', 'VALIDATION', 'items');
    if (p.has_recipe) throw new HttpError(400, `«${p.name}» — блюдо со своей техкартой, продуктом быть не может`, 'VALIDATION', 'items');
  }
  await db.query('UPDATE products SET track_stock = TRUE WHERE id = ANY($1::int[]) AND NOT track_stock', [ids]);
}

/** Продукты состава с ценами закупки — под блокировкой строк в порядке id (как при продаже) */
export async function lockIngredients(db: Db, ids: number[]): Promise<Map<number, Omit<RecipeLine, 'qty'>>> {
  if (!ids.length) return new Map();
  const { rows } = await db.query<{ id: number; name: string; by_weight: boolean; cost_price: number }>(
    'SELECT id, name, by_weight, cost_price FROM products WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE',
    [[...new Set(ids)]],
  );
  return new Map(rows.map((r) => [r.id, { ingredientId: r.id, name: r.name, byWeight: r.by_weight, costPrice: r.cost_price }]));
}

/** Оплату визита отменили — материалы услуг обратно на склад: при новой оплате они спишутся снова */
export async function restoreVisitStock(db: Db, visitId: number, userId: number): Promise<void> {
  const { rows } = await db.query<{ product_id: number; qty: number; unit_cost: number | null }>(
    `SELECT product_id, -SUM(qty_delta)::int AS qty, MAX(unit_cost) AS unit_cost FROM stock_moves WHERE visit_id = $1 GROUP BY product_id ORDER BY product_id`,
    [visitId],
  );
  for (const r of rows) {
    if (r.qty <= 0) continue;
    changed('products');
    await db.query('UPDATE products SET stock_qty = stock_qty + $1 WHERE id = $2', [r.qty, r.product_id]);
    await restoreBatches(db, r.product_id, r.qty, 'bar');
    await db.query(`INSERT INTO stock_moves (product_id, qty_delta, kind, visit_id, unit_cost, created_by) VALUES ($1, $2, 'sale_cancel', $3, $4, $5)`, [r.product_id, r.qty, visitId, r.unit_cost, userId]);
  }
}

/** Удалили чек — вернуть на склад всё, что он списал (и товары, и продукты техкарт) */
export async function restoreSaleStock(db: Db, saleId: number, userId: number): Promise<void> {
  const { rows } = await db.query<{ product_id: number; qty: number; unit_cost: number | null }>(
    `SELECT product_id, -SUM(qty_delta)::int AS qty, MAX(unit_cost) AS unit_cost
     FROM stock_moves WHERE sale_id = $1 AND kind = 'sale' GROUP BY product_id ORDER BY product_id`,
    [saleId],
  );
  for (const r of rows) {
    if (r.qty <= 0) continue;
    changed('products');
    await db.query('UPDATE products SET stock_qty = stock_qty + $1 WHERE id = $2', [r.qty, r.product_id]);
    await restoreBatches(db, r.product_id, r.qty, 'bar');
    await db.query(
      `INSERT INTO stock_moves (product_id, qty_delta, kind, sale_id, unit_cost, created_by) VALUES ($1, $2, 'sale_cancel', $3, $4, $5)`,
      [r.product_id, r.qty, saleId, r.unit_cost, userId],
    );
  }
}
