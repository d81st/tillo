import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { requireModule } from '../../lib/modules.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { withTx } from '../../lib/db.js';
import { audit } from '../../lib/audit.js';
import { requireOpenShift } from '../../lib/shift.js';
import { resolveCustomer } from '../../lib/customers.js';
import { settle } from '../../lib/settlement.js';
import { shopOrderViews } from './orders.js';

/**
 * Интернет-магазин: заказы из общего каталога.
 * Оплата становится обычной продажей — касса, склад и отчёты те же, что у кассы.
 */
export const shopRouter = Router();
shopRouter.use(authRequired, requireModule('shop'));

shopRouter.get(
  '/orders',
  requirePerm('shop.manage', 'shop.pay', 'reports.view'),
  asyncHandler(async (_req, res) => {
    res.json(await shopOrderViews(pool, `o.status = 'open' OR o.created_at > now() - interval '7 days'`));
  }),
);

const itemSchema = z.object({
  productId: z.number().int(),
  qty: z.number().int().min(1).max(999),
});

shopRouter.post(
  '/orders',
  requirePerm('shop.manage'),
  asyncHandler(async (req, res) => {
    const d = parseBody(
      z.object({
        customerName: z.string().trim().max(80).optional().default(''),
        phone: z.string().max(30).optional().default(''),
        items: z.array(itemSchema).min(1, 'Добавьте товар').max(30),
        fulfillment: z.enum(['pickup', 'delivery']).optional().default('pickup'),
        address: z.string().trim().max(200).optional().default(''),
        note: z.string().trim().max(300).optional().default(''),
      }),
      req.body,
    );
    if (d.fulfillment === 'delivery' && !req.user!.modules.includes('delivery')) {
      throw new HttpError(400, 'Доставка выключена. Включите направление «Доставка» или оформите самовывоз.', 'MODULE_OFF', 'fulfillment');
    }
    if (d.fulfillment === 'delivery' && d.address.length < 4) {
      throw new HttpError(400, 'Укажите адрес доставки', 'VALIDATION', 'address');
    }
    const id = await withTx(async (client) => {
      const ids = [...new Set(d.items.map((i) => i.productId))];
      const prod = await client.query<{ id: number; name: string; price: number; is_active: boolean; by_weight: boolean }>(
        'SELECT id, name, price, is_active, by_weight FROM products WHERE id = ANY($1::int[])',
        [ids],
      );
      const byId = new Map(prod.rows.map((p) => [p.id, p]));
      const lines = d.items.map((i) => {
        const p = byId.get(i.productId);
        if (!p || !p.is_active) throw new HttpError(400, 'Товар не найден или скрыт из каталога', 'VALIDATION', 'items');
        if (p.by_weight) throw new HttpError(400, `«${p.name}» продаётся на вес — пробейте его на кассе`, 'VALIDATION', 'items');
        return { productId: p.id, name: p.name, price: p.price, qty: i.qty };
      });
      const customerId = d.phone.trim()
        ? await resolveCustomer(client, { phone: d.phone, customerName: d.customerName || 'Клиент магазина' }, false)
        : null;
      const { rows } = await client.query<{ id: number }>(
        `INSERT INTO shop_orders (customer_id, customer_name, phone, fulfillment, address, delivery_status, note, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [customerId, customerId ? '' : d.customerName, d.phone.trim(), d.fulfillment, d.fulfillment === 'delivery' ? d.address : '',
          d.fulfillment === 'delivery' ? 'ready' : null, d.note, req.user!.id],
      );
      for (const line of lines) {
        await client.query(
          'INSERT INTO shop_order_items (order_id, product_id, name, price, qty) VALUES ($1, $2, $3, $4, $5)',
          [rows[0].id, line.productId, line.name, line.price, line.qty],
        );
      }
      return rows[0].id;
    });
    const [order] = await shopOrderViews(pool, 'o.id = $1', [id]);
    res.status(201).json(order);
  }),
);

shopRouter.post(
  '/orders/:id(\\d+)/pay',
  requirePerm('shop.pay'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(z.object({ method: z.enum(['cash', 'card']) }), req.body, 'Выберите способ оплаты');
    const user = req.user!;
    await withTx(async (client) => {
      const shift = await requireOpenShift(client);
      const order = await client.query<{ id: number; status: string; customer_id: number | null; fulfillment: string }>(
        'SELECT id, status, customer_id, fulfillment FROM shop_orders WHERE id = $1 FOR UPDATE',
        [id],
      );
      const o = order.rows[0];
      if (!o) throw new HttpError(404, 'Заказ не найден');
      if (o.status !== 'open') throw new HttpError(409, o.status === 'paid' ? 'Заказ уже оплачен' : 'Заказ отменён', 'NOT_ACTIVE');
      const items = await client.query<{ product_id: number; name: string; price: number; qty: number }>(
        'SELECT product_id, name, price, qty FROM shop_order_items WHERE order_id = $1 ORDER BY id',
        [id],
      );
      if (!items.rows.length) throw new HttpError(400, 'В заказе нет товаров', 'EMPTY');
      const due = items.rows.reduce((s, i) => s + i.price * i.qty, 0);
      const prods = await client.query<{ id: number; name: string; cost_price: number; track_stock: boolean; stock_qty: number }>(
        'SELECT id, name, cost_price, track_stock, stock_qty FROM products WHERE id = ANY($1::int[]) FOR UPDATE',
        [[...new Set(items.rows.map((i) => i.product_id))]],
      );
      const byId = new Map(prods.rows.map((p) => [p.id, p]));
      const need = new Map<number, number>();
      for (const i of items.rows) need.set(i.product_id, (need.get(i.product_id) ?? 0) + i.qty);
      for (const [pid, qty] of need) {
        const p = byId.get(pid);
        if (!p) throw new HttpError(400, 'Товар заказа больше не в каталоге', 'VALIDATION', 'items');
        if (p.track_stock && p.stock_qty < qty) throw new HttpError(409, `«${p.name}»: в наличии только ${p.stock_qty}`, 'OUT_OF_STOCK');
      }
      const sale = await client.query<{ id: number }>(
        `INSERT INTO sales (created_by, payment_method, total, note, shift_id, customer_id) VALUES ($1, NULL, $2, $3, $4, $5) RETURNING id`,
        [user.id, due, `Интернет-магазин #${id}`, shift.id, o.customer_id],
      );
      const saleId = sale.rows[0].id;
      for (const i of items.rows) {
        const p = byId.get(i.product_id)!;
        await client.query(
          `INSERT INTO sale_items (sale_id, product_id, product_name, unit_price, qty, amount, unit_cost) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [saleId, i.product_id, i.name, i.price, i.qty, i.price * i.qty, p.cost_price],
        );
        if (p.track_stock) {
          await client.query('UPDATE products SET stock_qty = stock_qty - $1 WHERE id = $2', [i.qty, p.id]);
          await client.query(
            `INSERT INTO stock_moves (product_id, qty_delta, kind, sale_id, unit_cost, created_by) VALUES ($1, $2, 'sale', $3, $4, $5)`,
            [p.id, -i.qty, saleId, p.cost_price, user.id],
          );
        }
      }
      const paid = await settle(client, {
        due,
        settlement: due > 0 ? { payments: [{ method: b.method, amount: due }] } : { payments: [] },
        source: 'sale',
        saleId,
        user,
        shiftId: shift.id,
        debtReason: 'Магазин',
      });
      await client.query('UPDATE sales SET payment_method = $1, customer_id = COALESCE(customer_id, $2) WHERE id = $3', [paid.label, paid.customerId, saleId]);
      await client.query(
        `UPDATE shop_orders SET status = 'paid', total = $1, sale_id = $2, shift_id = $3, closed_at = now(), customer_id = COALESCE(customer_id, $4) WHERE id = $5`,
        [due, saleId, shift.id, paid.customerId, id],
      );
      await audit(client, user.id, 'shop.pay', 'shop_order', id, null, { due, method: b.method, fulfillment: o.fulfillment });
    });
    const [order] = await shopOrderViews(pool, 'o.id = $1', [id]);
    res.json(order);
  }),
);

shopRouter.post(
  '/orders/:id(\\d+)/cancel',
  requirePerm('shop.manage', 'shop.pay'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(z.object({ reason: z.string().trim().max(200).optional().default('') }), req.body ?? {});
    await withTx(async (client) => {
      const order = await client.query<{ status: string; delivery_status: string | null }>(
        'SELECT status, delivery_status FROM shop_orders WHERE id = $1 FOR UPDATE',
        [id],
      );
      const o = order.rows[0];
      if (!o) throw new HttpError(404, 'Заказ не найден');
      if (o.status !== 'open') throw new HttpError(409, 'Оплаченный заказ отменяется возвратом на кассе', 'NOT_ACTIVE');
      if (o.delivery_status === 'out') throw new HttpError(409, 'Заказ уже у курьера', 'DELIVERY_OUT');
      await client.query(
        `UPDATE shop_orders SET status = 'cancelled', cancel_reason = $1, closed_at = now() WHERE id = $2`,
        [b.reason, id],
      );
      await audit(client, req.user!.id, 'shop.cancel', 'shop_order', id, null, b.reason ? { reason: b.reason } : null);
    });
    const [order] = await shopOrderViews(pool, 'o.id = $1', [id]);
    res.json(order);
  }),
);
