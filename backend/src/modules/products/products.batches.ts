import type { Db } from '../../core/db.js';
import { query } from '../../db/pool.js';
import { config } from '../../config.js';

type Loc = 'bar' | 'warehouse';

/** Партия со сроком. Количество — в тех же единицах, что остаток товара (штуки или граммы). */
export async function addBatch(
  db: Db,
  a: { productId: number; qty: number; expiresOn: string; location: Loc; receiptId: number | null },
) {
  if (a.qty <= 0) return;
  await db.query(
    `INSERT INTO product_batches (product_id, qty, received_qty, expires_on, receipt_id, location)
     VALUES ($1, $2, $2, $3::date, $4, $5)`,
    [a.productId, a.qty, a.expiresOn, a.receiptId, a.location],
  );
}

/**
 * Списать продажу или списание с партий этой полки.
 * Сначала та, у которой срок раньше. Если партий меньше, чем продали — остаток был без срока, его не трогаем.
 */
export async function consumeBatches(db: Db, productId: number, qty: number, location: Loc) {
  if (qty <= 0) return;
  const { rows } = await db.query<{ id: number; qty: number }>(
    `SELECT id, qty FROM product_batches
     WHERE product_id = $1 AND location = $2 AND qty > 0
     ORDER BY expires_on NULLS LAST, id
     FOR UPDATE`,
    [productId, location],
  );
  let left = qty;
  for (const b of rows) {
    if (left <= 0) break;
    const take = Math.min(Number(b.qty), left);
    await db.query('UPDATE product_batches SET qty = qty - $2 WHERE id = $1', [b.id, take]);
    left -= take;
  }
}

/** Возврат продажи кладём обратно в партию, откуда её могли взять: где ещё есть свободное место до полученного. */
export async function restoreBatches(db: Db, productId: number, qty: number, location: Loc = 'bar') {
  if (qty <= 0) return;
  const { rows } = await db.query<{ id: number; room: number }>(
    `SELECT id, received_qty - qty AS room FROM product_batches
     WHERE product_id = $1 AND location = $2 AND qty < received_qty
     ORDER BY expires_on NULLS LAST, id
     FOR UPDATE`,
    [productId, location],
  );
  let left = qty;
  for (const b of rows) {
    if (left <= 0) break;
    const add = Math.min(Number(b.room), left);
    if (add <= 0) continue;
    await db.query('UPDATE product_batches SET qty = qty + $2 WHERE id = $1', [b.id, add]);
    left -= add;
  }
}

/** Перенос между складом и баром: срок едет вместе с количеством. */
export async function moveBatchQty(db: Db, productId: number, qty: number, from: Loc, to: Loc) {
  if (qty <= 0 || from === to) return;
  const { rows } = await db.query<{ id: number; qty: number; expires_on: Date | null; receipt_id: number | null }>(
    `SELECT id, qty, expires_on, receipt_id FROM product_batches
     WHERE product_id = $1 AND location = $2 AND qty > 0
     ORDER BY expires_on NULLS LAST, id
     FOR UPDATE`,
    [productId, from],
  );
  let left = qty;
  for (const b of rows) {
    if (left <= 0) break;
    const take = Math.min(Number(b.qty), left);
    await db.query('UPDATE product_batches SET qty = qty - $2 WHERE id = $1', [b.id, take]);
    const day = b.expires_on ? new Date(b.expires_on).toISOString().slice(0, 10) : null;
    await db.query(
      `INSERT INTO product_batches (product_id, qty, received_qty, expires_on, receipt_id, location)
       VALUES ($1, $2, $2, $3::date, $4, $5)`,
      [productId, take, day, b.receipt_id, to],
    );
    left -= take;
  }
}

/** Партии, у которых срок в ближайшие дни или уже прошёл. */
export async function listExpiring(days: number) {
  const { rows } = await query(
    `SELECT b.id, b.product_id, p.name, p.by_weight, b.qty, b.expires_on, b.location
     FROM product_batches b JOIN products p ON p.id = b.product_id
     WHERE b.qty > 0 AND b.expires_on IS NOT NULL
       AND b.expires_on <= ((now() AT TIME ZONE $1)::date + $2::int)
     ORDER BY b.expires_on, p.name`,
    [config.businessTimezone, days],
  );
  return rows.map((r) => ({
    id: r.id as number,
    productId: r.product_id as number,
    name: r.name as string,
    byWeight: r.by_weight as boolean,
    qty: Number(r.qty),
    expiresOn: r.expires_on instanceof Date ? r.expires_on.toISOString().slice(0, 10) : String(r.expires_on).slice(0, 10),
    location: r.location as string,
  }));
}
