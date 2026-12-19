import { pool, query } from '../../db/pool.js';
import { audit } from '../../core/lib/audit.js';
import { withTx } from '../../core/lib/db.js';
import { HttpError } from '../../middleware/errors.js';
import type { AuthUser } from '../../middleware/auth.js';
import { telegramBotUsername } from '../../core/telegram/index.js';
import { createOrder } from './shop.service.js';
import type { ShopOnlineSettingsInput } from './shop.schema.js';
import { shopOrderViews, type ShopOrderView } from './shop.views.js';

/**
 * Заказы из Telegram-бота. Клиент собирает корзину в боте — заказ появляется в «Магазине» с пометкой Telegram,
 * дальше всё как у обычного заказа: оплату принимает кассир, склад списывается при оплате.
 * Функции каталога и заказа бот вызывает в контексте бизнеса (withBusinessContext) — клиент видит только его товары.
 */

/** Сколько неоплаченных заказов из бота может висеть у одного клиента — защита от засорения списка */
const OPEN_LIMIT = 3;

export interface ShopOnlineSettings {
  onlineOrders: boolean;
  telegramModule: boolean;
  deliveryModule: boolean;
  botConfigured: boolean;
  /** Ссылка для клиентов: открывает бота сразу на каталоге этого бизнеса */
  orderLink: string | null;
}

export async function shopOnlineSettings(): Promise<ShopOnlineSettings> {
  const { rows } = await query<{ business_id: number; shop_online_orders: boolean; modules: string[] }>(
    'SELECT business_id, shop_online_orders, modules FROM business_settings WHERE business_id = app_business_id()',
  );
  const r = rows[0];
  const bot = telegramBotUsername();
  return {
    onlineOrders: !!r?.shop_online_orders,
    telegramModule: !!r?.modules?.includes('telegram'),
    deliveryModule: !!r?.modules?.includes('delivery'),
    botConfigured: !!bot,
    orderLink: bot && r ? `https://t.me/${bot}?start=m${r.business_id}` : null,
  };
}

export async function updateShopOnlineSettings(b: ShopOnlineSettingsInput, user: AuthUser): Promise<ShopOnlineSettings> {
  const old = await shopOnlineSettings();
  await query('UPDATE business_settings SET shop_online_orders = $1, updated_at = now() WHERE business_id = app_business_id()', [b.onlineOrders]);
  await audit(pool, user.id, 'shop.online_settings', 'business', user.businessId, { onlineOrders: old.onlineOrders }, b);
  return shopOnlineSettings();
}

export interface OnlineProduct {
  id: number;
  name: string;
  price: number;
  category: string;
  /** Остаток, если товар учитывается на складе; null — без учёта (блюда, услуги) */
  stock: number | null;
}

/** Что клиент может заказать в боте: видимые товары на продажу, поштучно, которые есть в наличии */
export async function onlineCatalog(): Promise<OnlineProduct[]> {
  const { rows } = await query<{ id: number; name: string; price: number; category: string; track_stock: boolean; stock_qty: number }>(
    `SELECT id, name, price, category, track_stock, stock_qty FROM products
     WHERE is_active AND for_sale AND NOT by_weight AND price > 0 AND (NOT track_stock OR stock_qty > 0)
     ORDER BY LOWER(category), LOWER(name), id LIMIT 400`,
  );
  return rows.map((r) => ({ id: r.id, name: r.name, price: r.price, category: r.category, stock: r.track_stock ? r.stock_qty : null }));
}

export interface OnlineOrderInput {
  chatId: number;
  phone: string;
  customerName: string;
  items: Array<{ productId: number; qty: number }>;
  fulfillment: 'pickup' | 'delivery';
  address: string;
}

/** Заказ из бота: те же правила, что у заказа кассира, плюс проверка остатка сразу — клиенту не обещают то, чего нет */
export async function createOnlineOrder(d: OnlineOrderInput, deliveryOn: boolean): Promise<ShopOrderView> {
  const open = await query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM shop_orders WHERE tg_chat_id = $1 AND status = 'open'`, [d.chatId]);
  if (open.rows[0].n >= OPEN_LIMIT) {
    throw new HttpError(409, `У вас уже ${OPEN_LIMIT} неоплаченных заказа. Заберите или отмените их в «Мои заказы».`, 'ORDER_LIMIT');
  }
  return createOrder(
    { customerName: d.customerName, phone: d.phone, items: d.items, fulfillment: d.fulfillment, address: d.address, note: '' },
    null,
    deliveryOn,
    { source: 'telegram', chatId: d.chatId },
  );
}

/** Заказы этого чата в бизнесе — новые сверху */
export function onlineOrdersOf(chatId: number, limit = 5): Promise<ShopOrderView[]> {
  return shopOrderViews(pool, 'o.tg_chat_id = $1', [chatId]).then((list) => list.slice(0, limit));
}

/** Клиент отменяет свой заказ из бота: только неоплаченный и пока он не у курьера */
export async function cancelOnlineOrder(orderId: number, chatId: number): Promise<ShopOrderView> {
  await withTx(async (client) => {
    const order = await client.query<{ status: string; delivery_status: string | null }>(
      'SELECT status, delivery_status FROM shop_orders WHERE id = $1 AND tg_chat_id = $2 FOR UPDATE',
      [orderId, chatId],
    );
    const o = order.rows[0];
    if (!o) throw new HttpError(404, 'Заказ не найден');
    if (o.status === 'cancelled') throw new HttpError(409, 'Заказ уже отменён', 'NOT_ACTIVE');
    if (o.status !== 'open') throw new HttpError(409, 'Заказ уже оплачен — для возврата обратитесь в магазин', 'NOT_ACTIVE');
    if (o.delivery_status === 'out') throw new HttpError(409, 'Заказ уже у курьера', 'DELIVERY_OUT');
    await client.query(`UPDATE shop_orders SET status = 'cancelled', cancel_reason = 'Отменил клиент в Telegram', closed_at = now() WHERE id = $1`, [orderId]);
    await audit(client, null, 'shop.cancel', 'shop_order', orderId, null, { reason: 'Отменил клиент в Telegram' });
  });
  const [view] = await shopOrderViews(pool, 'o.id = $1', [orderId]);
  return view;
}
