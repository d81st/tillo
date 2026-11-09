import { HttpError } from '../../middleware/errors.js';
import { qtyText } from './products.model.js';
import type { Db } from '../../core/db.js';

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

/** Списать со склада проданное: товар — сам, блюдо — продукты по техкарте. Движения привязаны к чеку */
export async function takeStock(db: Db, saleId: number, userId: number, p: SaleProduct, qty: number): Promise<void> {
  if (p.recipe.length) {
    for (const r of p.recipe) {
      const need = r.qty * qty;
      await db.query('UPDATE products SET stock_qty = stock_qty - $1 WHERE id = $2', [need, r.ingredientId]);
      await db.query(
        `INSERT INTO stock_moves (product_id, qty_delta, kind, sale_id, unit_cost, comment, created_by)
         VALUES ($1, $2, 'sale', $3, $4, $5, $6)`,
        [r.ingredientId, -need, saleId, r.costPrice, `Техкарта «${p.name}» × ${qty}`, userId],
      );
    }
    return;
  }
  if (!p.trackStock) return;
  await db.query('UPDATE products SET stock_qty = stock_qty - $1 WHERE id = $2', [qty, p.id]);
  p.stockQty -= qty;
  await db.query(
    `INSERT INTO stock_moves (product_id, qty_delta, kind, sale_id, unit_cost, created_by) VALUES ($1, $2, 'sale', $3, $4, $5)`,
    [p.id, -qty, saleId, p.costPrice, userId],
  );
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
    await db.query('UPDATE products SET stock_qty = stock_qty + $1 WHERE id = $2', [r.qty, r.product_id]);
    await db.query(
      `INSERT INTO stock_moves (product_id, qty_delta, kind, sale_id, unit_cost, created_by) VALUES ($1, $2, 'sale_cancel', $3, $4, $5)`,
      [r.product_id, r.qty, saleId, r.unit_cost, userId],
    );
  }
}
