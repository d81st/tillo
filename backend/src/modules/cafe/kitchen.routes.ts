import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { assertPerm, requirePerm } from '../../middleware/auth.js';
import { withTx } from '../../lib/db.js';
import { lockOrder, one } from './orders.model.js';

export const kitchenRouter = Router();

// Статус позиции: повар — «готовлю» и «готово»; официант — «подано» (напитки — сразу, без кухни)
kitchenRouter.post(
  '/items/:itemId(\\d+)/status',
  requirePerm('kitchen.view', 'orders.manage'),
  asyncHandler(async (req, res) => {
    const itemId = parseId(req.params.itemId);
    const { status } = parseBody(z.object({ status: z.enum(['cooking', 'ready', 'served']) }), req.body);
    const user = req.user!;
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
    res.json(await one(pool, orderId));
  }),
);

// Экран кухни: что готовить (по порядку отправки) и что готово, но ещё не забрали
kitchenRouter.get(
  '/kitchen',
  // Владелец и отчёты — только просмотр экрана кухни
  requirePerm('kitchen.view', 'orders.manage', 'reports.view'),
  asyncHandler(async (_req, res) => {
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
    res.json(
      rows.map((r) => ({
        id: r.id,
        orderId: r.order_id,
        name: r.name,
        qty: r.qty,
        note: r.note,
        options: (r.options as Array<{ name: string }>).map((o) => o.name),
        status: r.status,
        sentAt: r.sent_at,
        cookingAt: r.cooking_at,
        readyAt: r.ready_at,
        tableName: r.table_name ?? null,
        label: r.label,
        waiterName: r.waiter_name ?? null,
      })),
    );
  }),
);
