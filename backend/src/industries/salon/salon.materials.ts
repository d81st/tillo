import { HttpError } from '../../middleware/errors.js';
import { audit } from '../../core/lib/audit.js';
import { withTx, type Db } from '../../core/lib/db.js';
import { assertIngredients, lockIngredients, recipeCost, takeIngredients, type RecipeLine } from '../../core/products/index.js';

/** Материал услуги для экрана: сколько уходит на одну услугу и почём */
export interface MaterialView {
  ingredientId: number;
  name: string;
  qty: number;
  byWeight: boolean;
  costPrice: number;
  stockQty: number;
}

/** Материалы всех услуг одним запросом — для списка услуг */
export async function materialsByService(db: Db, serviceId?: number): Promise<Map<number, { items: MaterialView[]; cost: number }>> {
  const { rows } = await db.query<{ service_id: number; ingredient_id: number; qty: number; name: string; by_weight: boolean; cost_price: number; stock_qty: number }>(
    `SELECT m.service_id, m.ingredient_id, m.qty, p.name, p.by_weight, p.cost_price, p.stock_qty
     FROM service_materials m JOIN products p ON p.id = m.ingredient_id
     WHERE $1::int IS NULL OR m.service_id = $1
     ORDER BY m.service_id, m.sort_order, m.id`,
    [serviceId ?? null],
  );
  const out = new Map<number, { items: MaterialView[]; cost: number }>();
  for (const r of rows) {
    const v = out.get(r.service_id) ?? { items: [], cost: 0 };
    v.items.push({ ingredientId: r.ingredient_id, name: r.name, qty: r.qty, byWeight: r.by_weight, costPrice: r.cost_price, stockQty: r.stock_qty });
    out.set(r.service_id, v);
  }
  for (const v of out.values()) v.cost = recipeCost(v.items);
  return out;
}

/** Сохранить материалы услуги целиком: пустой список убирает расход */
export async function saveMaterials(serviceId: number, items: Array<{ ingredientId: number; qty: number }>, userId: number) {
  return withTx(async (client) => {
    const svc = await client.query('SELECT 1 FROM services WHERE id = $1 FOR UPDATE', [serviceId]);
    if (!svc.rowCount) throw new HttpError(404, 'Услуга не найдена');
    await assertIngredients(client, items);
    const old = (await materialsByService(client, serviceId)).get(serviceId);
    await client.query('DELETE FROM service_materials WHERE service_id = $1', [serviceId]);
    for (const [k, i] of items.entries()) {
      await client.query('INSERT INTO service_materials (service_id, ingredient_id, qty, sort_order) VALUES ($1, $2, $3, $4)', [serviceId, i.ingredientId, i.qty, k]);
    }
    await audit(client, userId, 'service.materials', 'service', serviceId,
      { items: (old?.items ?? []).map((i) => ({ ingredientId: i.ingredientId, qty: i.qty })) }, { items });
    return (await materialsByService(client, serviceId)).get(serviceId) ?? { items: [], cost: 0 };
  });
}

/**
 * Оплата визита: списать материалы его услуг со склада. Возвращает себестоимость материалов по строкам визита.
 * Нехватка материала визит не останавливает — продукт уходит в минус и виден на складе.
 */
export async function takeVisitMaterials(
  db: Db,
  visitId: number,
  userId: number,
  items: Array<{ id: number; service_id: number | null; name: string; qty: number }>,
): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  const serviceIds = [...new Set(items.map((i) => i.service_id).filter((x): x is number => x !== null))];
  if (!serviceIds.length) return out;
  const { rows } = await db.query<{ service_id: number; ingredient_id: number; qty: number }>(
    'SELECT service_id, ingredient_id, qty FROM service_materials WHERE service_id = ANY($1::int[]) ORDER BY service_id, sort_order, id',
    [serviceIds],
  );
  if (!rows.length) return out;
  const products = await lockIngredients(db, rows.map((r) => r.ingredient_id));
  for (const i of items) {
    if (i.service_id === null) continue;
    const recipe: RecipeLine[] = rows
      .filter((r) => r.service_id === i.service_id && products.has(r.ingredient_id))
      .map((r) => ({ ...products.get(r.ingredient_id)!, qty: r.qty }));
    if (!recipe.length) continue;
    out.set(i.id, await takeIngredients(db, { visitId }, userId, recipe, i.qty, `Услуга «${i.name}» × ${i.qty}, визит #${visitId}`));
  }
  return out;
}
