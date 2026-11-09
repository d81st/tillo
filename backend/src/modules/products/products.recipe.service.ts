import { z } from 'zod';
import { HttpError } from '../../middleware/errors.js';
import { withTx, type Db } from '../../core/db.js';
import { audit } from '../../core/audit.js';
import { assertIngredients, recipeCost } from './products.selling.js';
import type { recipeSchema } from './products.recipe.schema.js';

export interface RecipeItemView {
  ingredientId: number;
  name: string;
  qty: number;
  byWeight: boolean;
  costPrice: number;
  /** Сколько этого продукта сейчас на складе (может уйти в минус, если приход ещё не внесли) */
  stockQty: number;
}

export interface RecipeView {
  items: RecipeItemView[];
  /** Себестоимость порции по сегодняшним ценам продуктов */
  cost: number;
}

/** Техкарты всех блюд одним запросом — для списка товаров */
export async function recipesByProduct(db: Db, productId?: number): Promise<Map<number, RecipeView>> {
  const { rows } = await db.query<{ product_id: number; ingredient_id: number; qty: number; name: string; by_weight: boolean; cost_price: number; stock_qty: number }>(
    `SELECT r.product_id, r.ingredient_id, r.qty, p.name, p.by_weight, p.cost_price, p.stock_qty
     FROM product_recipe_items r JOIN products p ON p.id = r.ingredient_id
     WHERE $1::int IS NULL OR r.product_id = $1
     ORDER BY r.product_id, r.sort_order, r.id`,
    [productId ?? null],
  );
  const out = new Map<number, RecipeView>();
  for (const r of rows) {
    const v = out.get(r.product_id) ?? { items: [], cost: 0 };
    v.items.push({ ingredientId: r.ingredient_id, name: r.name, qty: r.qty, byWeight: r.by_weight, costPrice: r.cost_price, stockQty: r.stock_qty });
    out.set(r.product_id, v);
  }
  for (const v of out.values()) v.cost = recipeCost(v.items);
  return out;
}

export async function getRecipe(db: Db, id: number): Promise<RecipeView> {
  return (await recipesByProduct(db, id)).get(id) ?? { items: [], cost: 0 };
}

/**
 * Сохранить состав блюда. Продукты — товары этого же бизнеса; блюдо не может быть продуктом другого блюда
 * (без вложенных техкарт: одна продажа — одно понятное списание).
 */
export async function saveRecipe(id: number, b: z.infer<typeof recipeSchema>, userId: number): Promise<RecipeView> {
  const ids = b.items.map((i) => i.ingredientId);
  return withTx(async (client) => {
    const dish = await client.query<{ name: string; by_weight: boolean }>('SELECT name, by_weight FROM products WHERE id = $1 FOR UPDATE', [id]);
    if (!dish.rows[0]) throw new HttpError(404, 'Товар не найден');
    // Техкарта — на порцию; блюдо на вес пришлось бы пересчитывать на граммы
    if (ids.length && dish.rows[0].by_weight) throw new HttpError(400, 'Техкарта — на порцию: у товара на вес её не бывает', 'VALIDATION', 'items');
    if (ids.length) {
      const used = await client.query<{ name: string }>(
        `SELECT p.name FROM product_recipe_items r JOIN products p ON p.id = r.product_id WHERE r.ingredient_id = $1
         UNION ALL SELECT s.name FROM service_materials m JOIN services s ON s.id = m.service_id WHERE m.ingredient_id = $1 LIMIT 1`,
        [id],
      );
      if (used.rows[0]) throw new HttpError(400, `«${dish.rows[0].name}» уже продукт в составе «${used.rows[0].name}» — у продукта своей техкарты нет`, 'VALIDATION', 'items');
    }
    await assertIngredients(client, b.items, id);
    const old = await getRecipe(client, id);
    await client.query('DELETE FROM product_recipe_items WHERE product_id = $1', [id]);
    for (const [k, i] of b.items.entries()) {
      await client.query('INSERT INTO product_recipe_items (product_id, ingredient_id, qty, sort_order) VALUES ($1, $2, $3, $4)', [id, i.ingredientId, i.qty, k]);
    }
    // Блюдо готовят из продуктов — своего остатка у него нет (продукты переводит на учёт assertIngredients)
    if (ids.length) await client.query('UPDATE products SET track_stock = FALSE WHERE id = $1', [id]);
    await audit(client, userId, 'product.recipe', 'product', id,
      { items: old.items.map((i) => ({ ingredientId: i.ingredientId, qty: i.qty })) },
      { items: b.items });
    return getRecipe(client, id);
  });
}
