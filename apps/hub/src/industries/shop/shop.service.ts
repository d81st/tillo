import { pool } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import type { AuthUser } from '../../middleware/auth.js';
import { withTx } from '../../core/lib/db.js';
import { assertForSale, assertSellable, loadForSale, takeStock } from '../../core/products/index.js';
import { audit } from '../../core/lib/audit.js';
import { requireOpenShift } from '../../core/lib/shift.js';
import { resolveCustomer } from '../../core/lib/customers.js';
import { settle } from '../../core/lib/settlement.js';
import type { CancelOrderInput, CreateOrderInput, PayOrderInput } from './shop.schema.js';
import { shopOrderViews, type ShopOrderView } from './shop.views.js';
import { notifyShopOrder } from './shop.telegram.js';
import { changed } from '../../core/live/index.js';

/** Открытые заказы и закрытые за последнюю неделю */
export function listOrders(): Promise<ShopOrderView[]> {
  return shopOrderViews(pool, `o.status = 'open' OR o.created_at > now() - interval '7 days'`);
}

async function orderView(id: number): Promise<ShopOrderView> {
  const [order] = await shopOrderViews(pool, 'o.id = $1', [id]);
  return order;
}

/**
 * Заказ из общего каталога. Доставку принимает только включённый модуль «Доставка».
 * Заказ из Telegram-бота (online) собирает сам клиент: сотрудника у него нет, а остаток проверяется сразу —
 * клиенту нельзя обещать то, чего нет на полке. Списание, как и у заказа кассира, — при оплате.
 */
export async function createOrder(
  d: CreateOrderInput,
  userId: number | null,
  deliveryOn: boolean,
  online?: { source: 'telegram'; chatId: number },
): Promise<ShopOrderView> {
  if (d.fulfillment === 'delivery' && !deliveryOn) {
    throw new HttpError(400, 'Доставка выключена. Включите направление «Доставка» или оформите самовывоз.', 'MODULE_OFF', 'fulfillment');
  }
  if (d.fulfillment === 'delivery' && d.address.length < 4) {
    throw new HttpError(400, 'Укажите адрес доставки', 'VALIDATION', 'address');
  }
  const id = await withTx(async (client) => {
    const ids = [...new Set(d.items.map((i) => i.productId))];
    const prod = await client.query<{ id: number; name: string; price: number; is_active: boolean; by_weight: boolean; for_sale: boolean }>(
      'SELECT id, name, price, is_active, by_weight, for_sale FROM products WHERE id = ANY($1::int[])',
      [ids],
    );
    const byId = new Map(prod.rows.map((p) => [p.id, p]));
    const lines = d.items.map((i) => {
      const p = byId.get(i.productId);
      if (!p || !p.is_active) throw new HttpError(400, 'Товар не найден или скрыт из каталога', 'VALIDATION', 'items');
      assertForSale({ name: p.name, isActive: p.is_active, forSale: p.for_sale });
      if (p.by_weight) throw new HttpError(400, `«${p.name}» продаётся на вес — пробейте его на кассе`, 'VALIDATION', 'items');
      return { productId: p.id, name: p.name, price: p.price, qty: i.qty };
    });
    if (online) {
      const stock = await loadForSale(client, ids);
      const need = new Map<number, number>();
      for (const l of lines) need.set(l.productId, (need.get(l.productId) ?? 0) + l.qty);
      for (const [pid, qty] of need) assertSellable(stock.get(pid), qty);
    }
    const customerId = d.phone.trim()
      ? await resolveCustomer(client, { phone: d.phone, customerName: d.customerName || 'Клиент магазина' }, false)
      : null;
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO shop_orders (customer_id, customer_name, phone, fulfillment, address, delivery_status, note, created_by, source, tg_chat_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [customerId, customerId ? '' : d.customerName, d.phone.trim(), d.fulfillment, d.fulfillment === 'delivery' ? d.address : '',
        d.fulfillment === 'delivery' ? 'ready' : null, d.note, userId, online?.source ?? 'staff', online?.chatId ?? null],
    );
    for (const line of lines) {
      await client.query(
        'INSERT INTO shop_order_items (order_id, product_id, name, price, qty) VALUES ($1, $2, $3, $4, $5)',
        [rows[0].id, line.productId, line.name, line.price, line.qty],
      );
    }
    return rows[0].id;
  });
  return orderView(id);
}

/** Оплата становится обычной продажей: касса смены, склад и отчёты те же, что у кассы */
export async function payOrder(id: number, b: PayOrderInput, user: AuthUser): Promise<ShopOrderView> {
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
    // Остатки и себестоимость (у блюда — по техкарте) под блокировкой
    const byId = await loadForSale(client, items.rows.map((i) => i.product_id));
    const need = new Map<number, number>();
    for (const i of items.rows) need.set(i.product_id, (need.get(i.product_id) ?? 0) + i.qty);
    for (const [pid, qty] of need) assertSellable(byId.get(pid), qty, { atPayment: true });
    const sale = await client.query<{ id: number }>(
      `INSERT INTO sales (created_by, payment_method, total, note, shift_id, customer_id) VALUES ($1, NULL, $2, $3, $4, $5) RETURNING id`,
      [user.id, due, `Интернет-магазин #${id}`, shift.id, o.customer_id],
    );
    const saleId = sale.rows[0].id;
    for (const i of items.rows) {
      const p = byId.get(i.product_id)!;
      await client.query(
        `INSERT INTO sale_items (sale_id, product_id, product_name, unit_price, qty, amount, unit_cost) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [saleId, i.product_id, i.name, i.price, i.qty, i.price * i.qty, p.unitCost],
      );
      await takeStock(client, saleId, user.id, p, i.qty);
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
    changed('sales');
    await client.query(
      `UPDATE shop_orders SET status = 'paid', total = $1, sale_id = $2, shift_id = $3, closed_at = now(), customer_id = COALESCE(customer_id, $4) WHERE id = $5`,
      [due, saleId, shift.id, paid.customerId, id],
    );
    await audit(client, user.id, 'shop.pay', 'shop_order', id, null, { due, method: b.method, fulfillment: o.fulfillment });
  });
  // Клиенту из бота — что заказ оплачен; ошибка Telegram оплату не отменяет
  void notifyShopOrder(id, 'paid').catch(() => {});
  return orderView(id);
}

/** Отменить можно только неоплаченный заказ, который ещё не у курьера */
export async function cancelOrder(id: number, b: CancelOrderInput, userId: number): Promise<ShopOrderView> {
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
    await audit(client, userId, 'shop.cancel', 'shop_order', id, null, b.reason ? { reason: b.reason } : null);
  });
  void notifyShopOrder(id, 'cancelled').catch(() => {});
  return orderView(id);
}
