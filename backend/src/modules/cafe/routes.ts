import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { requireModule } from '../../lib/modules.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { assertPerm, authRequired, can, requirePerm, type AuthUser } from '../../middleware/auth.js';
import { withTx, type Db } from '../../lib/db.js';
import { audit } from '../../lib/audit.js';
import { requireOpenShift } from '../../lib/shift.js';
import { settle, settlementSchema } from '../../lib/settlement.js';
import { getSettings } from '../../lib/settings.js';
import { discountFromPercent } from '../sessions/billing.js';

/**
 * Кафе: зал со столами, заказы, экран кухни.
 * Позиция заказа: new (у официанта) → sent (на кухне) → cooking → ready → served; отмена после кухни — с причиной.
 * Оплата превращает заказ в обычную продажу: касса смены, списание склада, отчёты — как у продаж бара.
 */
export const cafeRouter = Router();
cafeRouter.use(authRequired, requireModule('cafe'));

const SEE = ['orders.manage', 'orders.pay', 'kitchen.view', 'reports.view'] as const;
const LIVE = ['new', 'sent', 'cooking', 'ready', 'served'];

/* ============================== Столы ============================== */

function tableView(r: Record<string, unknown>) {
  return { id: r.id as number, name: r.name as string, zone: r.zone as string, seats: r.seats as number, sortOrder: r.sort_order as number, isActive: r.is_active as boolean };
}

cafeRouter.get(
  '/tables',
  requirePerm(...SEE, 'tables.manage'),
  asyncHandler(async (req, res) => {
    const all = can(req.user, 'tables.manage') && req.query.all === '1';
    const { rows } = await query(`SELECT * FROM cafe_tables ${all ? '' : 'WHERE is_active'} ORDER BY sort_order, id`);
    res.json(rows.map(tableView));
  }),
);

const tableSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название стола').max(40),
  zone: z.string().trim().max(40).optional().default(''),
  seats: z.number().int().min(1, 'Мест — от 1').max(100).optional().default(4),
  sortOrder: z.number().int().optional().default(0),
  isActive: z.boolean().optional().default(true),
});

cafeRouter.post(
  '/tables',
  requirePerm('tables.manage'),
  asyncHandler(async (req, res) => {
    const d = parseBody(tableSchema, req.body);
    const { rows } = await query(
      'INSERT INTO cafe_tables (name, zone, seats, sort_order, is_active) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [d.name, d.zone, d.seats, d.sortOrder, d.isActive],
    );
    await audit(pool, req.user!.id, 'cafe.table_create', 'cafe_table', rows[0].id, null, d);
    res.status(201).json(tableView(rows[0]));
  }),
);

cafeRouter.put(
  '/tables/:id(\\d+)',
  requirePerm('tables.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const d = parseBody(tableSchema, req.body);
    if (!d.isActive) {
      const busy = await query(`SELECT 1 FROM cafe_orders WHERE table_id = $1 AND status = 'open'`, [id]);
      if (busy.rowCount) throw new HttpError(409, 'За столом открыт заказ — сначала закройте его', 'TABLE_BUSY', 'isActive');
    }
    const { rows } = await query(
      'UPDATE cafe_tables SET name = $1, zone = $2, seats = $3, sort_order = $4, is_active = $5 WHERE id = $6 RETURNING *',
      [d.name, d.zone, d.seats, d.sortOrder, d.isActive, id],
    );
    if (!rows[0]) throw new HttpError(404, 'Стол не найден');
    res.json(tableView(rows[0]));
  }),
);

/* ============================== Заказы ============================== */

async function orderView(db: Db, ids: number[] | null, where = '', params: unknown[] = []) {
  const { rows } = await db.query(
    `SELECT o.*, t.name AS table_name, COALESCE(NULLIF(w.full_name, ''), w.username) AS waiter_name,
            COALESCE((SELECT json_agg(json_build_object(
                        'id', i.id, 'productId', i.product_id, 'name', i.name, 'price', i.price, 'qty', i.qty, 'note', i.note,
                        'status', i.status, 'cancelReason', i.cancel_reason, 'createdAt', i.created_at, 'sentAt', i.sent_at, 'options', i.options,
                        'readyAt', i.ready_at, 'servedAt', i.served_at) ORDER BY i.id)
                      FROM cafe_order_items i WHERE i.order_id = o.id), '[]') AS items
     FROM cafe_orders o
     LEFT JOIN cafe_tables t ON t.id = o.table_id
     LEFT JOIN users w ON w.id = o.waiter_id
     WHERE ${ids ? 'o.id = ANY($1::int[])' : where}
     ORDER BY o.opened_at, o.id`,
    ids ? [ids] : params,
  );
  return rows.map((r) => {
    const items = r.items as Array<{ price: number; qty: number; status: string }>;
    const live = items.filter((i) => i.status !== 'cancelled');
    return {
      id: r.id as number,
      tableId: r.table_id as number | null,
      tableName: (r.table_name as string | null) ?? null,
      status: r.status as 'open' | 'paid' | 'cancelled',
      guests: r.guests as number,
      label: r.label as string,
      note: r.note as string,
      waiterId: r.waiter_id as number | null,
      waiterName: (r.waiter_name as string | null) ?? null,
      openedAt: r.opened_at,
      closedAt: r.closed_at,
      items,
      // Открытый заказ — живая сумма; оплаченный — зафиксированная
      total: r.status === 'paid' ? Number(r.total) : live.reduce((s, i) => s + i.price * i.qty, 0),
      newCount: items.filter((i) => i.status === 'new').length,
      readyCount: items.filter((i) => i.status === 'ready').length,
      discountAmount: Number(r.discount_amount ?? 0),
      serviceAmount: Number(r.service_amount ?? 0),
      cancelReason: r.cancel_reason as string,
    };
  });
}

async function one(db: Db, id: number) {
  const [o] = await orderView(db, [id]);
  if (!o) throw new HttpError(404, 'Заказ не найден');
  return o;
}

async function lockOrder(db: Db, id: number) {
  const { rows } = await db.query<{ id: number; status: string; table_id: number | null; waiter_id: number | null }>(
    'SELECT id, status, table_id, waiter_id FROM cafe_orders WHERE id = $1 FOR UPDATE',
    [id],
  );
  if (!rows[0]) throw new HttpError(404, 'Заказ не найден');
  if (rows[0].status !== 'open') throw new HttpError(409, rows[0].status === 'paid' ? 'Заказ уже оплачен' : 'Заказ отменён', 'NOT_ACTIVE');
  return rows[0];
}

// Зал: столы с открытыми заказами и заказы с собой
cafeRouter.get(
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

cafeRouter.get(
  '/orders/:id(\\d+)',
  requirePerm(...SEE),
  asyncHandler(async (req, res) => {
    res.json(await one(pool, parseId(req.params.id)));
  }),
);

// Новый заказ: на стол (за столом не должно быть открытого) или с собой
cafeRouter.post(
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

/** Сколько этого товара уже в открытых заказах (ещё не оплачено, но обещано гостям) */
async function reserved(db: Db, productId: number, exceptItemId?: number): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    `SELECT COALESCE(SUM(i.qty), 0)::int AS n FROM cafe_order_items i JOIN cafe_orders o ON o.id = i.order_id
     WHERE o.status = 'open' AND i.product_id = $1 AND i.status <> 'cancelled' AND ($2::int IS NULL OR i.id <> $2)`,
    [productId, exceptItemId ?? null],
  );
  return rows[0].n;
}

async function assertStock(db: Db, product: { id: number; name: string; track_stock: boolean; stock_qty: number }, qty: number, exceptItemId?: number) {
  if (!product.track_stock) return;
  const left = product.stock_qty - (await reserved(db, product.id, exceptItemId));
  if (left < qty) throw new HttpError(409, left <= 0 ? `«${product.name}» закончился` : `«${product.name}»: осталось ${left}`, 'OUT_OF_STOCK', 'qty');
}

/**
 * Проверить выбор вариантов блюда: из каждой группы «один из» — ровно один, добавки — по желанию.
 * Возвращает снимок (название, прибавка к цене) — он хранится в позиции заказа.
 */
async function resolveOptions(db: Db, productId: number, ids: number[]): Promise<Array<{ id: number; group: string; name: string; priceDelta: number }>> {
  const { rows } = await db.query<{ id: number; kind: 'one' | 'add'; group_name: string; name: string; price_delta: number }>(
    'SELECT id, kind, group_name, name, price_delta FROM product_options WHERE product_id = $1 AND is_active ORDER BY sort_order, id',
    [productId],
  );
  const unique = [...new Set(ids)];
  const picked = rows.filter((r) => unique.includes(r.id));
  if (picked.length !== unique.length) throw new HttpError(400, 'Вариант блюда не найден — обновите меню', 'VALIDATION', 'options');
  const groups = [...new Set(rows.filter((r) => r.kind === 'one').map((r) => r.group_name))];
  for (const g of groups) {
    const n = picked.filter((r) => r.kind === 'one' && r.group_name === g).length;
    if (n !== 1) throw new HttpError(400, n === 0 ? `Выберите: ${g}` : `${g}: можно выбрать только один вариант`, 'VALIDATION', 'options');
  }
  return picked.map((r) => ({ id: r.id, group: r.kind === 'one' ? r.group_name : '', name: r.name, priceDelta: r.price_delta }));
}

// Добавить позицию: цена — из меню на момент заказа; одинаковая новая позиция без комментария складывается
cafeRouter.post(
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
cafeRouter.put(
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

/** Отменить позицию после кухни — кассир или администратор, с причиной (блюдо могли уже приготовить) */
function canCancelSent(user: AuthUser) {
  return can(user, 'orders.pay') || can(user, 'session.void');
}

cafeRouter.post(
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
cafeRouter.post(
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

// Статус позиции: повар — «готовлю» и «готово»; официант — «подано» (напитки — сразу, без кухни)
cafeRouter.post(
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
cafeRouter.get(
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

// Пересадить гостей за другой свободный стол
cafeRouter.post(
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
cafeRouter.post(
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

/**
 * Оплата заказа (счёт): позиции без отменённых → продажа (sales + sale_items) со списанием склада,
 * скидка с правом и лимитом, оплата через общий расчёт (наличные / карта / в долг / частями).
 */
cafeRouter.post(
  '/orders/:id(\\d+)/pay',
  requirePerm('orders.pay'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(
      z.object({
        settlement: settlementSchema.default({ payments: [] }),
        payRest: z.enum(['cash', 'card']).optional(),
        discount: z
          .object({ amount: z.number().int().min(0).optional(), percent: z.number().int().min(0).max(100).optional(), reason: z.string().trim().max(200).default('') })
          .optional(),
      }),
      req.body,
      'Укажите способ оплаты',
    );
    const user = req.user!;
    const out = await withTx(async (client) => {
      const shift = await requireOpenShift(client);
      const order = await lockOrder(client, id);
      const items = await client.query<{ id: number; product_id: number; name: string; price: number; qty: number; status: string }>(
        `SELECT id, product_id, name, price, qty, status FROM cafe_order_items WHERE order_id = $1 AND status <> 'cancelled' ORDER BY id`,
        [id],
      );
      if (!items.rows.length) throw new HttpError(400, 'В заказе нет позиций — отмените его', 'EMPTY');
      const notSent = items.rows.filter((i) => i.status === 'new');
      if (notSent.length) throw new HttpError(409, `Не отправлено на кухню: ${notSent.map((i) => i.name).join(', ')}. Отправьте или уберите`, 'NOT_SENT');
      const gross = items.rows.reduce((s, i) => s + i.price * i.qty, 0);
      // Скидка: с правом, в пределах лимита сотрудника и с причиной
      let discount = 0;
      if (b.discount && (b.discount.amount || b.discount.percent)) {
        assertPerm(user, 'discount.apply', 'Нет права на скидку');
        discount = b.discount.percent ? discountFromPercent(gross, b.discount.percent) : Math.min(gross, b.discount.amount ?? 0);
        // Точно, без округления: при лимите 10% скидка 10,4% уже не проходит
        if (discount * 100 > gross * user.discountLimitPct) {
          throw new HttpError(403, `Скидка больше вашего лимита (${user.discountLimitPct}%)`, 'DISCOUNT_LIMIT', 'discount');
        }
        if (b.discount.reason.length < 2) throw new HttpError(400, 'Укажите причину скидки', 'VALIDATION', 'reason');
      }
      // Обслуживание — процент заведения к счёту за столом (с собой — без него), от суммы после скидки
      const pct = order.table_id ? await servicePct(client) : 0;
      const service = serviceFor(gross - discount, pct);
      const due = gross - discount + service;
      const settings = await getSettings(client);
      // Склад: продают только то, что есть
      const prods = await client.query<{ id: number; name: string; cost_price: number; track_stock: boolean; stock_qty: number }>(
        'SELECT id, name, cost_price, track_stock, stock_qty FROM products WHERE id = ANY($1::int[]) FOR UPDATE',
        [[...new Set(items.rows.map((i) => i.product_id))]],
      );
      const byId = new Map(prods.rows.map((p) => [p.id, p]));
      const need = new Map<number, number>();
      for (const i of items.rows) need.set(i.product_id, (need.get(i.product_id) ?? 0) + i.qty);
      for (const [pid, qty] of need) {
        const p = byId.get(pid)!;
        if (p.track_stock && p.stock_qty < qty) {
          throw new HttpError(409, `«${p.name}»: ${settings.separateWarehouse ? 'на баре' : 'в наличии'} только ${p.stock_qty}`, 'OUT_OF_STOCK');
        }
      }
      const sale = await client.query<{ id: number }>(
        `INSERT INTO sales (created_by, payment_method, total, note, shift_id, order_id) VALUES ($1, NULL, $2, $3, $4, $5) RETURNING id`,
        [user.id, due, [discount ? `Скидка ${discount}: ${b.discount?.reason ?? ''}` : '', service ? `Обслуживание ${pct}%: ${service}` : ''].filter(Boolean).join('; '), shift.id, id],
      );
      const saleId = sale.rows[0].id;
      // Скидка распределяется по позициям пропорционально — отчёты по блюдам видят реальную выручку
      let left = discount;
      for (const [k, i] of items.rows.entries()) {
        const amount = i.price * i.qty;
        const cut = k === items.rows.length - 1 ? left : Math.floor((discount * amount) / Math.max(1, gross));
        left -= cut;
        const p = byId.get(i.product_id)!;
        await client.query(
          `INSERT INTO sale_items (sale_id, product_id, product_name, unit_price, qty, amount, unit_cost) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [saleId, i.product_id, i.name, i.price, i.qty, amount - cut, p.cost_price],
        );
        if (p.track_stock) {
          await client.query('UPDATE products SET stock_qty = stock_qty - $1 WHERE id = $2', [i.qty, p.id]);
          await client.query(
            `INSERT INTO stock_moves (product_id, qty_delta, kind, sale_id, unit_cost, created_by) VALUES ($1, $2, 'sale', $3, $4, $5)`,
            [p.id, -i.qty, saleId, p.cost_price, user.id],
          );
        }
      }
      // «Остальное — наличными / картой»: дополняет части оплаты до суммы к оплате
      let settlement = b.settlement;
      if (b.payRest && due > 0) {
        const parts = settlement.payments.reduce((s, p) => s + p.amount, 0);
        if (due - parts > 0) settlement = { ...settlement, payments: [...settlement.payments, { method: b.payRest, amount: due - parts }] };
      }
      const r = await settle(client, { due, settlement, source: 'sale', saleId, user, shiftId: shift.id, debtReason: 'Кафе' });
      await client.query('UPDATE sales SET payment_method = $1, customer_id = $2 WHERE id = $3', [r.label, r.customerId, saleId]);
      await client.query(
        `UPDATE cafe_order_items SET status = 'served', served_at = COALESCE(served_at, now()) WHERE order_id = $1 AND status IN ('sent', 'cooking', 'ready')`,
        [id],
      );
      await client.query(
        `UPDATE cafe_orders SET status = 'paid', closed_at = now(), closed_by = $1, total = $2, sale_id = $3, discount_amount = $5, service_amount = $6 WHERE id = $4`,
        [user.id, due, saleId, id, discount, service],
      );
      if (discount) await audit(client, user.id, 'cafe.discount', 'cafe_order', id, null, { gross, discount }, b.discount?.reason ?? '');
      return { saleId, due, discount, service, paymentMethod: r.label, debtAmount: r.debtAmount };
    });
    res.json({ ...(await one(pool, id)), ...out });
  }),
);

/* ============================== Настройки кафе ============================== */

async function servicePct(db: Db): Promise<number> {
  const { rows } = await db.query<{ p: string }>('SELECT cafe_service_pct AS p FROM business_settings WHERE club_id = app_club_id()');
  return Number(rows[0]?.p ?? 0);
}

/** Обслуживание: процент от суммы, до 100 сум (как скидка) */
export function serviceFor(base: number, pct: number): number {
  if (pct <= 0 || base <= 0) return 0;
  return Math.round((base * pct) / 100 / 100) * 100;
}

cafeRouter.get(
  '/settings',
  requirePerm(...SEE, 'tables.manage'),
  asyncHandler(async (_req, res) => {
    res.json({ servicePct: await servicePct(pool) });
  }),
);

cafeRouter.put(
  '/settings',
  requirePerm('settings.manage', 'tables.manage'),
  asyncHandler(async (req, res) => {
    const b = parseBody(z.object({ servicePct: z.number().min(0, 'От 0%').max(30, 'Не больше 30%') }), req.body);
    const pct = Math.round(b.servicePct * 10) / 10;
    const old = await servicePct(pool);
    await query('UPDATE business_settings SET cafe_service_pct = $1, updated_at = now() WHERE club_id = app_club_id()', [pct]);
    await audit(pool, req.user!.id, 'cafe.settings', 'business', req.user!.clubId, { servicePct: old }, { servicePct: pct });
    res.json({ servicePct: pct });
  }),
);
