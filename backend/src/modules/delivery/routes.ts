import { Router } from 'express';
import { pool } from '../../db/pool.js';
import { requireModule } from '../../lib/modules.js';
import { HttpError, asyncHandler, parseId } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { withTx } from '../../lib/db.js';
import { audit } from '../../lib/audit.js';
import { shopOrderViews } from '../shop/orders.js';

/**
 * Доставка ведёт заказы интернет-магазина, которые оформили с адресом.
 * Своего каталога и своей кассы у неё нет.
 */
export const deliveryRouter = Router();
deliveryRouter.use(authRequired, requireModule('delivery'));

deliveryRouter.get(
  '/orders',
  requirePerm('delivery.manage', 'shop.manage', 'reports.view'),
  asyncHandler(async (_req, res) => {
    res.json(await shopOrderViews(pool, `o.fulfillment = 'delivery' AND o.status <> 'cancelled' AND COALESCE(o.delivery_status, 'ready') <> 'done'`));
  }),
);

const NEXT: Record<string, 'out' | 'done'> = { ready: 'out', out: 'done' };

deliveryRouter.post(
  '/orders/:id(\\d+)/advance',
  requirePerm('delivery.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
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
      await audit(client, req.user!.id, 'delivery.advance', 'shop_order', id, { deliveryStatus: from }, { deliveryStatus: to });
    });
    const [order] = await shopOrderViews(pool, 'o.id = $1', [id]);
    res.json(order);
  }),
);
