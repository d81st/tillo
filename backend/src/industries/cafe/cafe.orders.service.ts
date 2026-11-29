import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { withTx } from '../../core/lib/db.js';
import { audit } from '../../core/lib/audit.js';
import { assertForSale } from '../../core/products/index.js';
import { canCancelSent } from './cafe.access.js';
import { assertStock, lockOrder, one, orderView, resolveOptions } from './cafe.orders.model.js';
import { servicePct } from './cafe.settings.service.js';
import { tableView } from './cafe.tables.service.js';
import { upcomingReservations } from './cafe.reservations.service.js';
import { openOrderSchema, addItemSchema, updateItemSchema, cancelItemSchema, moveOrderSchema, cancelOrderSchema } from './cafe.orders.schema.js';
import type { AuthUser } from '../../middleware/auth.js';

export async function hallBoard() {
  const [tables, orders, pct, reservations] = await Promise.all([
    query('SELECT * FROM cafe_tables WHERE is_active ORDER BY sort_order, id'),
    orderView(pool, null, `o.status = 'open'`),
    servicePct(pool),
    upcomingReservations(pool),
  ]);
  return ({ tables: tables.rows.map(tableView), orders, servicePct: pct, reservations });
}

export async function getOrder() {

}

export async function openOrder(d: z.infer<typeof openOrderSchema>, userId: number) {
  const id = await withTx(async (client) => {
    if (d.tableId) {
      const t = await client.query('SELECT 1 FROM cafe_tables WHERE id = $1 AND is_active', [d.tableId]);
      if (!t.rowCount) throw new HttpError(400, 'Стол не найден', 'VALIDATION', 'tableId');
      const open = await client.query<{ id: number }>(`SELECT id FROM cafe_orders WHERE table_id = $1 AND status = 'open'`, [d.tableId]);
      if (open.rows[0]) throw new HttpError(409, 'За этим столом уже открыт заказ', 'TABLE_BUSY', 'tableId');
    }
    try {
      const { rows } = await client.query<{ id: number }>(
        'INSERT INTO cafe_orders (table_id, guests, label, note, waiter_id) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [d.tableId, d.guests, d.label, d.note, userId],
      );
      return rows[0].id;
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new HttpError(409, 'За этим столом уже открыт заказ', 'TABLE_BUSY', 'tableId');
      throw err;
    }
  });
  return (await one(pool, id));
}

export async function addItem(id: number, d: z.infer<typeof addItemSchema>, userId: number) {
  await withTx(async (client) => {
    await lockOrder(client, id);
    const p = await client.query<{ id: number; name: string; price: number; is_active: boolean; track_stock: boolean; stock_qty: number; by_weight: boolean; for_sale: boolean }>(
      'SELECT id, name, price, is_active, track_stock, stock_qty, by_weight, for_sale FROM products WHERE id = $1 FOR UPDATE',
      [d.productId],
    );
    const prod = p.rows[0];
    if (!prod || !prod.is_active) throw new HttpError(400, 'Блюдо не найдено или скрыто из меню', 'VALIDATION', 'productId');
    assertForSale({ name: prod.name, isActive: prod.is_active, forSale: prod.for_sale });
    // Заказ считает порции; товар на вес продаётся через кассу
    if (prod.by_weight) throw new HttpError(400, `«${prod.name}» продаётся на вес — пробейте его через кассу`, 'VALIDATION', 'productId');
    const chosen = await resolveOptions(client, prod.id, d.options);
    const price = Math.max(0, prod.price + chosen.reduce((sum, o) => sum + o.priceDelta, 0));
    const optionsJson = JSON.stringify(chosen);
    // Одинаковое блюдо с теми же вариантами и без комментария — в одну строку
    const same = d.note
      ? null
      : (await client.query<{ id: number; qty: number }>(
          `SELECT id, qty FROM cafe_order_items WHERE order_id = $1 AND product_id = $2 AND status = 'new' AND note = '' AND options = $3::jsonb LIMIT 1`,
          [id, d.productId, optionsJson],
        )).rows[0];
    if (same) {
      if (same.qty + d.qty > 99) throw new HttpError(400, 'Не больше 99 в одной позиции', 'VALIDATION', 'qty');
      await assertStock(client, prod, same.qty + d.qty, same.id);
      await client.query('UPDATE cafe_order_items SET qty = qty + $1 WHERE id = $2', [d.qty, same.id]);
    } else {
      await assertStock(client, prod, d.qty);
      await client.query(
        'INSERT INTO cafe_order_items (order_id, product_id, name, price, qty, note, created_by, options) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)',
        [id, prod.id, prod.name, price, d.qty, d.note, userId, optionsJson],
      );
    }
  });
  return (await one(pool, id));
}

export async function updateItem(itemId: number, d: z.infer<typeof updateItemSchema>) {
  const orderId = await withTx(async (client) => {
    const it = await client.query<{ order_id: number; status: string; product_id: number }>(
      'SELECT order_id, status, product_id FROM cafe_order_items WHERE id = $1 FOR UPDATE',
      [itemId],
    );
    const item = it.rows[0];
    if (!item) throw new HttpError(404, 'Позиция не найдена');
    await lockOrder(client, item.order_id);
    if (item.status !== 'new') throw new HttpError(409, 'Позиция уже на кухне — поменять нельзя, только отменить', 'SENT');
    if (d.qty !== undefined) {
      const p = await client.query('SELECT id, name, track_stock, stock_qty FROM products WHERE id = $1', [item.product_id]);
      await assertStock(client, p.rows[0], d.qty, itemId);
    }
    await client.query('UPDATE cafe_order_items SET qty = COALESCE($1, qty), note = COALESCE($2, note) WHERE id = $3', [d.qty ?? null, d.note ?? null, itemId]);
    return item.order_id;
  });
  return (await one(pool, orderId));
}

export async function cancelItem(itemId: number, b: z.infer<typeof cancelItemSchema>, user: AuthUser) {
  const orderId = await withTx(async (client) => {
    const it = await client.query<{ order_id: number; status: string; name: string; qty: number }>(
      'SELECT order_id, status, name, qty FROM cafe_order_items WHERE id = $1 FOR UPDATE',
      [itemId],
    );
    const item = it.rows[0];
    if (!item) throw new HttpError(404, 'Позиция не найдена');
    await lockOrder(client, item.order_id);
    if (item.status === 'cancelled') throw new HttpError(409, 'Позиция уже отменена', 'NOT_ACTIVE');
    if (item.status === 'new') {
      await client.query('DELETE FROM cafe_order_items WHERE id = $1', [itemId]);
      return item.order_id;
    }
    if (!canCancelSent(user)) throw new HttpError(403, 'Позиция уже на кухне — отменить может кассир или администратор', 'FORBIDDEN');
    if (b.reason.length < 2) throw new HttpError(400, 'Укажите причину отмены', 'VALIDATION', 'reason');
    await client.query(`UPDATE cafe_order_items SET status = 'cancelled', cancel_reason = $1 WHERE id = $2`, [b.reason, itemId]);
    await audit(client, user.id, 'cafe.item_cancel', 'cafe_order', item.order_id, { item: item.name, qty: item.qty, status: item.status }, null, b.reason);
    return item.order_id;
  });
  return (await one(pool, orderId));
}

export async function sendToKitchen(id: number) {
  await withTx(async (client) => {
    await lockOrder(client, id);
    const r = await client.query(`UPDATE cafe_order_items SET status = 'sent', sent_at = now() WHERE order_id = $1 AND status = 'new'`, [id]);
    if (!r.rowCount) throw new HttpError(400, 'Нет новых позиций для кухни', 'NOTHING_NEW');
  });
  return (await one(pool, id));
}

export async function moveOrder(id: number, tableId: z.infer<typeof moveOrderSchema>['tableId']) {
  await withTx(async (client) => {
    await lockOrder(client, id);
    if (tableId) {
      const busy = await client.query(`SELECT 1 FROM cafe_orders WHERE table_id = $1 AND status = 'open' AND id <> $2`, [tableId, id]);
      if (busy.rowCount) throw new HttpError(409, 'Этот стол занят', 'TABLE_BUSY', 'tableId');
    }
    await client.query('UPDATE cafe_orders SET table_id = $1 WHERE id = $2', [tableId, id]);
  });
  return (await one(pool, id));
}

export async function cancelOrder(id: number, b: z.infer<typeof cancelOrderSchema>, user: AuthUser) {
  await withTx(async (client) => {
    await lockOrder(client, id);
    const sent = await client.query(`SELECT 1 FROM cafe_order_items WHERE order_id = $1 AND status NOT IN ('new', 'cancelled')`, [id]);
    if (sent.rowCount) {
      if (!canCancelSent(user)) throw new HttpError(403, 'В заказе есть блюда с кухни — отменить может кассир или администратор', 'FORBIDDEN');
      if (b.reason.length < 2) throw new HttpError(400, 'Укажите причину отмены', 'VALIDATION', 'reason');
    }
    await client.query(`UPDATE cafe_order_items SET status = 'cancelled', cancel_reason = 'Заказ отменён' WHERE order_id = $1 AND status <> 'cancelled'`, [id]);
    await client.query(
      `UPDATE cafe_orders SET status = 'cancelled', cancel_reason = $1, closed_at = now(), closed_by = $2 WHERE id = $3`,
      [b.reason, user.id, id],
    );
    if (sent.rowCount) await audit(client, user.id, 'cafe.order_cancel', 'cafe_order', id, null, null, b.reason);
  });
  return (await one(pool, id));
}
