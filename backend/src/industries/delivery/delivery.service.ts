import { pool } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { withTx } from '../../core/lib/db.js';
import { audit } from '../../core/lib/audit.js';
import { shopOrderViews, type ShopOrderView } from '../shop/index.js';
import { notifyShopOrder } from '../../core/telegram/index.js';

/** Заказы с адресом, которые ещё не вручили */
export function listDeliveries(): Promise<ShopOrderView[]> {
  return shopOrderViews(pool, `o.fulfillment = 'delivery' AND o.status <> 'cancelled' AND COALESCE(o.delivery_status, 'ready') <> 'done'`);
}

const NEXT: Record<string, 'out' | 'done'> = { ready: 'out', out: 'done' };

/** Следующий шаг доставки: готов → у курьера → вручили. Курьер везёт только оплаченный заказ */
export async function advanceDelivery(id: number, userId: number): Promise<ShopOrderView> {
  await withTx(async (client) => {
    const order = await client.query<{ status: string; fulfillment: string; delivery_status: string | null }>(
      'SELECT status, fulfillment, delivery_status FROM shop_orders WHERE id = $1 FOR UPDATE',
      [id],
    );
    const o = order.rows[0];
    if (!o || o.fulfillment !== 'delivery') throw new HttpError(404, 'Заказ на доставку не найден');
    if (o.status !== 'paid') throw new HttpError(409, 'Сначала примите оплату заказа в магазине', 'NOT_PAID');
    const from = o.delivery_status ?? 'ready';
    const to = NEXT[from];
    if (!to) throw new HttpError(409, 'Заказ уже доставлен', 'NOT_ACTIVE');
    await client.query('UPDATE shop_orders SET delivery_status = $1 WHERE id = $2', [to, id]);
    await audit(client, userId, 'delivery.advance', 'shop_order', id, { deliveryStatus: from }, { deliveryStatus: to });
    return to;
  }).then((to) => {
    // Клиенту из бота — что заказ выехал или вручён
    void notifyShopOrder(id, to).catch(() => {});
  });
  const [order] = await shopOrderViews(pool, 'o.id = $1', [id]);
  return order;
}
