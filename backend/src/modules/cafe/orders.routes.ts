import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { withTx } from '../../lib/db.js';
import { audit } from '../../lib/audit.js';
import { SEE, canCancelSent } from './access.js';
import { assertStock, lockOrder, one, orderView, resolveOptions } from './orders.model.js';
import { servicePct } from './settings.routes.js';
import { tableView } from './tables.routes.js';

export const ordersRouter = Router();

// Зал: столы с открытыми заказами и заказы с собой
ordersRouter.get(
  '/board',
  requirePerm(...SEE),
  asyncHandler(async (_req, res) => {
    const [tables, orders, pct] = await Promise.all([
      query('SELECT * FROM cafe_tables WHERE is_active ORDER BY sort_order, id'),
      orderView(pool, null, `o.status = 'open'`),
      servicePct(pool),
    ]);
    res.json({ tables: tables.rows.map(tableView), orders, servicePct: pct });
  }),
);

ordersRouter.get(
  '/orders/:id(\\d+)',
  requirePerm(...SEE),
  asyncHandler(async (req, res) => {
    res.json(await one(pool, parseId(req.params.id)));
  }),
);

// Новый заказ: на стол (за столом не должно быть открытого) или с собой
ordersRouter.post(
  '/orders',
  requirePerm('orders.manage'),
  asyncHandler(async (req, res) => {
    const d = parseBody(
      z.object({
        tableId: z.number().int().nullable().optional().default(null),
        guests: z.number().int().min(0).max(100).optional().default(0),
        label: z.string().trim().max(60).optional().default(''),
        note: z.string().trim().max(300).optional().default(''),
      }),
      req.body,
    );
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
          [d.tableId, d.guests, d.label, d.note, req.user!.id],
        );
        return rows[0].id;
      } catch (err) {
        if ((err as { code?: string }).code === '23505') throw new HttpError(409, 'За этим столом уже открыт заказ', 'TABLE_BUSY', 'tableId');
        throw err;
      }
    });
    res.status(201).json(await one(pool, id));
  }),
);

// Добавить позицию: цена — из меню на момент заказа; одинаковая новая позиция без комментария складывается
ordersRouter.post(
  '/orders/:id(\\d+)/items',
  requirePerm('orders.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const d = parseBody(
      z.object({
        productId: z.number().int(),
        qty: z.number().int().min(1).max(99).optional().default(1),
        note: z.string().trim().max(120).optional().default(''),
        // Выбранные варианты и добавки блюда (id из меню)
        options: z.array(z.number().int()).max(20).optional().default([]),
      }),
      req.body,
    );
    await withTx(async (client) => {
      await lockOrder(client, id);
      const p = await client.query<{ id: number; name: string; price: number; is_active: boolean; track_stock: boolean; stock_qty: number; by_weight: boolean }>(
        'SELECT id, name, price, is_active, track_stock, stock_qty, by_weight FROM products WHERE id = $1 FOR UPDATE',
        [d.productId],
      );
      const prod = p.rows[0];
      if (!prod || !prod.is_active) throw new HttpError(400, 'Блюдо не найдено или скрыто из меню', 'VALIDATION', 'productId');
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
          [id, prod.id, prod.name, price, d.qty, d.note, req.user!.id, optionsJson],
        );
      }
    });
    res.status(201).json(await one(pool, id));
  }),
);

// Поменять количество или комментарий — пока позиция не ушла на кухню
ordersRouter.put(
  '/items/:itemId(\\d+)',
  requirePerm('orders.manage'),
  asyncHandler(async (req, res) => {
    const itemId = parseId(req.params.itemId);
    const d = parseBody(z.object({ qty: z.number().int().min(1).max(99).optional(), note: z.string().trim().max(120).optional() }), req.body);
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
    res.json(await one(pool, orderId));
  }),
);

ordersRouter.post(
  '/items/:itemId(\\d+)/cancel',
  requirePerm('orders.manage', 'orders.pay'),
  asyncHandler(async (req, res) => {
    const itemId = parseId(req.params.itemId);
    const b = parseBody(z.object({ reason: z.string().trim().max(200).optional().default('') }), req.body ?? {});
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
      if (!canCancelSent(req.user!)) throw new HttpError(403, 'Позиция уже на кухне — отменить может кассир или администратор', 'FORBIDDEN');
      if (b.reason.length < 2) throw new HttpError(400, 'Укажите причину отмены', 'VALIDATION', 'reason');
      await client.query(`UPDATE cafe_order_items SET status = 'cancelled', cancel_reason = $1 WHERE id = $2`, [b.reason, itemId]);
      await audit(client, req.user!.id, 'cafe.item_cancel', 'cafe_order', item.order_id, { item: item.name, qty: item.qty, status: item.status }, null, b.reason);
      return item.order_id;
    });
    res.json(await one(pool, orderId));
  }),
);

// «На кухню»: все новые позиции заказа уходят повару
ordersRouter.post(
  '/orders/:id(\\d+)/send',
  requirePerm('orders.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    await withTx(async (client) => {
      await lockOrder(client, id);
      const r = await client.query(`UPDATE cafe_order_items SET status = 'sent', sent_at = now() WHERE order_id = $1 AND status = 'new'`, [id]);
      if (!r.rowCount) throw new HttpError(400, 'Нет новых позиций для кухни', 'NOTHING_NEW');
    });
    res.json(await one(pool, id));
  }),
);

// Пересадить гостей за другой свободный стол
ordersRouter.post(
  '/orders/:id(\\d+)/move',
  requirePerm('orders.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { tableId } = parseBody(z.object({ tableId: z.number().int().nullable() }), req.body);
    await withTx(async (client) => {
      await lockOrder(client, id);
      if (tableId) {
        const busy = await client.query(`SELECT 1 FROM cafe_orders WHERE table_id = $1 AND status = 'open' AND id <> $2`, [tableId, id]);
        if (busy.rowCount) throw new HttpError(409, 'Этот стол занят', 'TABLE_BUSY', 'tableId');
      }
      await client.query('UPDATE cafe_orders SET table_id = $1 WHERE id = $2', [tableId, id]);
    });
    res.json(await one(pool, id));
  }),
);

// Отменить заказ целиком: пустой — официант; с отправленными на кухню позициями — кассир или администратор с причиной
ordersRouter.post(
  '/orders/:id(\\d+)/cancel',
  requirePerm('orders.manage', 'orders.pay'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(z.object({ reason: z.string().trim().max(200).optional().default('') }), req.body ?? {});
    await withTx(async (client) => {
      await lockOrder(client, id);
      const sent = await client.query(`SELECT 1 FROM cafe_order_items WHERE order_id = $1 AND status NOT IN ('new', 'cancelled')`, [id]);
      if (sent.rowCount) {
        if (!canCancelSent(req.user!)) throw new HttpError(403, 'В заказе есть блюда с кухни — отменить может кассир или администратор', 'FORBIDDEN');
        if (b.reason.length < 2) throw new HttpError(400, 'Укажите причину отмены', 'VALIDATION', 'reason');
      }
      await client.query(`UPDATE cafe_order_items SET status = 'cancelled', cancel_reason = 'Заказ отменён' WHERE order_id = $1 AND status <> 'cancelled'`, [id]);
      await client.query(
        `UPDATE cafe_orders SET status = 'cancelled', cancel_reason = $1, closed_at = now(), closed_by = $2 WHERE id = $3`,
        [b.reason, req.user!.id, id],
      );
      if (sent.rowCount) await audit(client, req.user!.id, 'cafe.order_cancel', 'cafe_order', id, null, null, b.reason);
    });
    res.json(await one(pool, id));
  }),
);
