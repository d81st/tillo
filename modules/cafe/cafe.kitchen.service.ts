import { z } from 'zod';
import { assertPerm, type AuthUser, HttpError, pool, query, withTx } from '@hub/kit';
import { lockOrder, one } from './cafe.orders.model.js';
import { setItemStatusSchema } from './cafe.kitchen.schema.js';
import type { KitchenItem } from './cafe.types.js';

export async function setItemStatus(itemId: number, status: z.infer<typeof setItemStatusSchema>['status'], user: AuthUser) {
  const NEXT: Record<string, string[]> = { cooking: ['sent'], ready: ['sent', 'cooking'], served: ['new', 'sent', 'cooking', 'ready'] };
  if (status !== 'served') assertPerm(user, 'kitchen.view', 'Отмечает повар');
  else assertPerm(user, 'orders.manage', 'Подаёт официант');
  const orderId = await withTx(async (client) => {
    const it = await client.query<{ order_id: number; status: string }>('SELECT order_id, status FROM cafe_order_items WHERE id = $1 FOR UPDATE', [itemId]);
    const item = it.rows[0];
    if (!item) throw new HttpError(404, 'Позиция не найдена');
    await lockOrder(client, item.order_id);
    if (!NEXT[status].includes(item.status)) throw new HttpError(409, 'Позиция уже в другом статусе — обновите экран', 'STATUS');
    const col = status === 'cooking' ? 'cooking_at' : status === 'ready' ? 'ready_at' : 'served_at';
    await client.query(
      `UPDATE cafe_order_items SET status = $1, ${col} = now(), sent_at = COALESCE(sent_at, now()) WHERE id = $2`,
      [status, itemId],
    );
    return item.order_id;
  });
  return (await one(pool, orderId));
}

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : null);

export async function kitchenQueue(): Promise<KitchenItem[]> {
  const { rows } = await query(
    `SELECT i.id, i.order_id, i.name, i.qty, i.note, i.options, i.status, i.sent_at, i.cooking_at, i.ready_at,
            o.table_id, t.name AS table_name, o.label, COALESCE(NULLIF(w.full_name, ''), w.username) AS waiter_name
     FROM cafe_order_items i
     JOIN cafe_orders o ON o.id = i.order_id AND o.status = 'open'
     LEFT JOIN cafe_tables t ON t.id = o.table_id
     LEFT JOIN users w ON w.id = o.waiter_id
     WHERE i.status IN ('sent', 'cooking', 'ready')
     ORDER BY i.sent_at, i.id`,
  );
  return (
    rows.map((r) => ({
      id: r.id as number,
      orderId: r.order_id as number,
      name: r.name as string,
      qty: r.qty as number,
      note: r.note as string,
      options: (r.options as Array<{ name: string }>).map((o) => o.name),
      status: r.status as KitchenItem['status'],
      sentAt: (r.sent_at as Date).toISOString(),
      cookingAt: iso(r.cooking_at),
      readyAt: iso(r.ready_at),
      tableName: (r.table_name as string | null) ?? null,
      label: r.label as string,
      waiterName: (r.waiter_name as string | null) ?? null,
    }))
  );
}
