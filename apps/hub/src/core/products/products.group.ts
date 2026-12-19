import { asSystem, pool, query } from '../../db/pool.js';
import { withTx, type Db } from '../lib/db.js';
import { groupShare } from '../lib/groups.js';

/**
 * Общий каталог группы бизнесов. Карточка товара (название, категория, единица, штрихкод, ИКПУ, на вес, цена) —
 * общая; строка товара у каждого бизнеса своя: остатки, себестоимость, порог «мало», видимость, закрепление.
 * Бизнес может поставить свою цену (own_price) — цена группы на него не действует.
 * Соседние бизнесы друг другу не видны, поэтому раздача изменений по группе — в системном режиме.
 */

const CARD_FIELDS = 'name, price, category, unit, barcode, ikpu, by_weight, for_sale';

/** Ключ, по которому одинаковые товары разных бизнесов становятся одной карточкой: штрихкод, иначе название */
const KEY_SQL = (p: string) => `CASE WHEN ${p}.barcode <> '' THEN 'b:' || ${p}.barcode ELSE 'n:' || LOWER(TRIM(${p}.name)) || ':' || ${p}.by_weight END`;

// Строки из базы без описанного типа: вызывающий код знает свои колонки
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }> };

/** Каждому бизнесу группы — строка для каждой карточки (с нулевым остатком), если её ещё нет */
async function fillMissing(client: Client, groupId: number, cardIds?: number[]) {
  await client.query(
    `INSERT INTO products (business_id, card_id, name, price, category, unit, barcode, ikpu, by_weight, for_sale,
                           cost_price, track_stock, is_active, stock_qty, warehouse_qty)
     SELECT b.id, c.id, c.name, c.price, c.category, c.unit, c.barcode, c.ikpu, c.by_weight, c.for_sale,
            COALESCE(src.cost_price, 0), COALESCE(src.track_stock, TRUE), TRUE, 0, 0
     FROM catalog_cards c
     JOIN businesses b ON b.group_id = c.group_id
     LEFT JOIN LATERAL (SELECT p.cost_price, p.track_stock FROM products p WHERE p.card_id = c.id ORDER BY p.id LIMIT 1) src ON TRUE
     WHERE c.group_id = $1 AND ($2::int[] IS NULL OR c.id = ANY($2))
       AND NOT EXISTS (SELECT 1 FROM products p WHERE p.business_id = b.id AND p.card_id = c.id)
     ON CONFLICT (business_id, barcode) WHERE barcode <> '' AND is_active DO NOTHING`,
    [groupId, cardIds ?? null],
  );
}

/**
 * Свести каталоги бизнесов группы: товары без карточки находят карточку по штрихкоду или названию
 * (или создают новую), потом каждому бизнесу добавляется то, чего у него нет. Можно запускать повторно.
 */
export async function syncGroupCatalog(groupId: number): Promise<void> {
  await asSystem(() =>
    withTx(async (client) => {
      const { rows } = await client.query(
        `SELECT p.id, ${KEY_SQL('p')} AS key, p.name, p.price, p.category, p.unit, p.barcode, p.ikpu, p.by_weight, p.for_sale
         FROM products p JOIN businesses b ON b.id = p.business_id
         WHERE b.group_id = $1 AND p.card_id IS NULL AND p.is_active
         ORDER BY p.business_id, p.id`,
        [groupId],
      );
      const existing = await client.query(`SELECT id, ${KEY_SQL('c')} AS key, price FROM catalog_cards c WHERE c.group_id = $1`, [groupId]);
      const byKey = new Map<string, { id: number; price: number }>(existing.rows.map((r) => [r.key, { id: r.id, price: r.price }]));
      for (const p of rows) {
        let card = byKey.get(p.key);
        if (!card) {
          const ins = await client.query(
            `INSERT INTO catalog_cards (group_id, ${CARD_FIELDS}) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id, price`,
            [groupId, p.name, p.price, p.category, p.unit, p.barcode, p.ikpu, p.by_weight, p.for_sale],
          );
          card = { id: ins.rows[0].id, price: ins.rows[0].price };
          byKey.set(p.key, card);
        }
        // Цена отличается от цены группы — у бизнеса остаётся своя
        await client.query('UPDATE products SET card_id = $2, own_price = (price <> $3) WHERE id = $1', [p.id, card.id, card.price]);
      }
      // Сведённые товары получают поля карточки: одно название и ИКПУ во всей группе (цена — если нет своей)
      await client.query(
        `UPDATE products p SET name = c.name, category = c.category, unit = c.unit, barcode = c.barcode, ikpu = c.ikpu, for_sale = c.for_sale,
                price = CASE WHEN p.own_price THEN p.price ELSE c.price END
         FROM catalog_cards c WHERE p.card_id = c.id AND c.group_id = $1 AND p.by_weight = c.by_weight`,
        [groupId],
      );
      await fillMissing(client, groupId);
    }),
  );
}

/** Выключили общий каталог (или бизнес вышел): товары остаются товарами бизнеса, связь снимается */
export async function unlinkGroupCatalog(groupId: number, businessIds?: number[]): Promise<void> {
  await asSystem(async () => {
    await query(
      `UPDATE products p SET card_id = NULL, own_price = FALSE FROM catalog_cards c
       WHERE p.card_id = c.id AND c.group_id = $1 AND ($2::int[] IS NULL OR p.business_id = ANY($2))`,
      [groupId, businessIds ?? null],
    );
    if (!businessIds) await query('DELETE FROM catalog_cards WHERE group_id = $1', [groupId]);
  });
}

/**
 * Товар создали или изменили в бизнесе группы с общим каталогом: обновить карточку группы и раздать её
 * остальным бизнесам (цену — тем, у кого нет своей). ownPrice — бизнес ставит свою цену.
 */
export async function pushProductToGroup(db: Db, productId: number, ownPrice: boolean): Promise<void> {
  const g = await groupShare(db, 'catalog');
  if (!g) return;
  const { rows } = await db.query<{ card_id: number | null; name: string; price: number; category: string; unit: string; barcode: string; ikpu: string; by_weight: boolean; for_sale: boolean }>(
    `SELECT card_id, ${CARD_FIELDS} FROM products WHERE id = $1`,
    [productId],
  );
  const p = rows[0];
  if (!p) return;
  let cardId = p.card_id;
  if (cardId) {
    // Своя цена — карточка группы сохраняет прежнюю цену
    await db.query(
      `UPDATE catalog_cards SET name = $2, category = $3, unit = $4, barcode = $5, ikpu = $6, by_weight = $7, for_sale = $8,
              price = CASE WHEN $10 THEN price ELSE $9 END, updated_at = now()
       WHERE id = $1`,
      [cardId, p.name, p.category, p.unit, p.barcode, p.ikpu, p.by_weight, p.for_sale, p.price, ownPrice],
    );
  } else {
    const ins = await db.query<{ id: number }>(
      `INSERT INTO catalog_cards (group_id, ${CARD_FIELDS}) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [g, p.name, p.price, p.category, p.unit, p.barcode, p.ikpu, p.by_weight, p.for_sale],
    );
    cardId = ins.rows[0].id;
  }
  await db.query('UPDATE products SET card_id = $2, own_price = $3 WHERE id = $1', [productId, cardId, ownPrice]);
  const card = cardId;
  await asSystem(() =>
    withTx(async (client) => {
      // Остальным бизнесам группы: поля карточки; вес ↔ штуки — остатки пересчитываем, как в своём бизнесе
      await client.query(
        `UPDATE products p SET name = c.name, category = c.category, unit = c.unit, barcode = c.barcode, ikpu = c.ikpu, for_sale = c.for_sale,
                price = CASE WHEN p.own_price THEN p.price ELSE c.price END,
                stock_qty = CASE WHEN p.by_weight = c.by_weight THEN p.stock_qty WHEN c.by_weight THEN p.stock_qty * 1000 ELSE ROUND(p.stock_qty / 1000.0) END,
                warehouse_qty = CASE WHEN p.by_weight = c.by_weight THEN p.warehouse_qty WHEN c.by_weight THEN p.warehouse_qty * 1000 ELSE ROUND(p.warehouse_qty / 1000.0) END,
                by_weight = c.by_weight
         FROM catalog_cards c WHERE c.id = $1 AND p.card_id = c.id AND p.id <> $2
           -- Тот же штрихкод уже у другого товара этого бизнеса — его строку не трогаем (штрихкод в бизнесе уникален)
           AND NOT (c.barcode <> '' AND EXISTS (SELECT 1 FROM products q WHERE q.business_id = p.business_id AND q.barcode = c.barcode AND q.is_active AND q.id <> p.id))`,
        [card, productId],
      );
      await fillMissing(client, g, [card]);
    }),
  );
}

/** Цена группы для формы товара: «своя цена» показывает, сколько стоит в группе */
export async function groupPrices(): Promise<Map<number, number>> {
  const g = await groupShare(pool, 'catalog');
  if (!g) return new Map();
  const { rows } = await query<{ id: number; price: number }>('SELECT id, price FROM catalog_cards WHERE group_id = $1', [g]);
  return new Map(rows.map((r) => [r.id, r.price]));
}
