import { asSystem, query, withBusinessContext } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { changed } from '../../core/live/index.js';
import { cancelOnlineOrder, createOnlineOrder, onlineCatalog, type OnlineProduct } from './shop.online.service.js';
import type { ShopOrderView } from './shop.views.js';
import { escapeHtml, placesOf, rememberPlace, send, tg, type BotSection, type TelegramLink } from '../../core/telegram/index.js';

/**
 * Заказ из каталога через бота. Бот общий для всех бизнесов, поэтому магазины клиента — это те,
 * куда он пришёл по ссылке заказа (t.me/бот?start=m<id>), и те, где он уже есть в базе клиентов.
 * Экраны — кнопки под одним сообщением (сообщение редактируется). Корзина хранится в базе (telegram_carts):
 * в данные кнопки она не помещается, а перезапуск сервера не должен её стирать.
 * Заказ становится обычным заказом «Магазина» с пометкой Telegram — оплату принимает кассир.
 */

export interface Shop {
  id: number;
  name: string;
  delivery: boolean;
}

const PAGE = 8;
const MAX_LINES = 30;
const MAX_QTY = 99;

/** Заказ из бота создан или отменён — экраны «Магазин» и «Доставка» этого бизнеса перечитают заказы */
function liveShop(businessId: number): void {
  changed('shop', businessId);
  changed('delivery', businessId);
}
const money = (n: number) => `${Math.round(n).toLocaleString('ru-RU')} сум`;
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

type Btn = { text: string; callback_data: string };
type Kb = { inline_keyboard: Btn[][] };
interface Screen {
  text: string;
  kb: Kb;
}

/** Бизнес принимает заказы из бота: модули включены, не заблокирован и подписка не в режиме «только просмотр» */
const SHOP_OPEN = `c.status = 'active' AND bs.shop_online_orders AND 'shop' = ANY(bs.modules) AND 'telegram' = ANY(bs.modules)
  AND (c.billing_free OR GREATEST(COALESCE(c.paid_until, '-infinity'), COALESCE(c.trial_until, '-infinity'))
       + make_interval(days => COALESCE((SELECT grace_days FROM platform_settings WHERE id = 1), 3)) > now())`;
const SHOP_COLS = `c.id, COALESCE(NULLIF(bs.name, ''), c.name) AS name, ('delivery' = ANY(bs.modules)) AS delivery`;

/** Магазины, где принимают заказы через бота и где этот клиент может заказать */
export async function shopsFor(link: TelegramLink): Promise<Shop[]> {
  const came = await placesOf(link.chat_id, 'shop');
  return asSystem(async () => {
    const { rows } = await query<Shop>(
      `SELECT ${SHOP_COLS} FROM businesses c JOIN business_settings bs ON bs.business_id = c.id
       WHERE ${SHOP_OPEN}
         AND (c.id = ANY($1::int[]) OR EXISTS (SELECT 1 FROM customers cu WHERE cu.business_id = c.id AND cu.phone = $2))
       ORDER BY c.id`,
      [came, link.phone],
    );
    return rows;
  });
}

/** Магазин по ссылке: принимает ли он заказы через бота */
export async function shopById(id: number): Promise<Shop | null> {
  return asSystem(async () => {
    const { rows } = await query<Shop>(
      `SELECT ${SHOP_COLS} FROM businesses c JOIN business_settings bs ON bs.business_id = c.id WHERE c.id = $1 AND ${SHOP_OPEN}`,
      [id],
    );
    return rows[0] ?? null;
  });
}

/* ============================== Корзина ============================== */

interface CartItem {
  productId: number;
  qty: number;
}
interface Cart {
  items: CartItem[];
  fulfillment: 'pickup' | 'delivery';
  address: string;
  awaiting: '' | 'address';
}
const EMPTY: Cart = { items: [], fulfillment: 'pickup', address: '', awaiting: '' };

async function getCart(chatId: number, shopId: number): Promise<Cart> {
  const { rows } = await asSystem(() =>
    query<Cart>('SELECT items, fulfillment, address, awaiting FROM telegram_carts WHERE chat_id = $1 AND business_id = $2', [chatId, shopId]),
  );
  return rows[0] ? { ...rows[0], items: Array.isArray(rows[0].items) ? rows[0].items : [] } : { ...EMPTY };
}

async function saveCart(chatId: number, shopId: number, cart: Cart): Promise<void> {
  await asSystem(() =>
    query(
      `INSERT INTO telegram_carts (chat_id, business_id, items, fulfillment, address, awaiting) VALUES ($1, $2, $3::jsonb, $4, $5, $6)
       ON CONFLICT (chat_id, business_id) DO UPDATE SET items = EXCLUDED.items, fulfillment = EXCLUDED.fulfillment,
         address = EXCLUDED.address, awaiting = EXCLUDED.awaiting, updated_at = now()`,
      [chatId, shopId, JSON.stringify(cart.items), cart.fulfillment, cart.address, cart.awaiting],
    ),
  );
}

async function clearCart(chatId: number, shopId: number): Promise<void> {
  await asSystem(() => query('DELETE FROM telegram_carts WHERE chat_id = $1 AND business_id = $2', [chatId, shopId]));
}

interface Line {
  product: OnlineProduct;
  qty: number;
}

/** Строки корзины по свежему каталогу: чего больше нет — выпадает, чего мало — уменьшается до остатка */
function cartLines(cart: Cart, catalog: OnlineProduct[]): Line[] {
  const byId = new Map(catalog.map((p) => [p.id, p]));
  const out: Line[] = [];
  for (const i of cart.items) {
    const product = byId.get(i.productId);
    if (!product) continue;
    const qty = Math.min(i.qty, product.stock ?? MAX_QTY, MAX_QTY);
    if (qty > 0) out.push({ product, qty });
  }
  return out;
}
const totalOf = (lines: Line[]) => lines.reduce((s, l) => s + l.product.price * l.qty, 0);
const countOf = (lines: Line[]) => lines.reduce((s, l) => s + l.qty, 0);

const catalogOf = (shop: Shop) => withBusinessContext(shop.id, onlineCatalog);
const categoriesOf = (catalog: OnlineProduct[]) => [...new Set(catalog.map((p) => p.category.trim()))].sort((a, b) => a.localeCompare(b, 'ru'));
const catName = (c: string) => c || 'Другое';

/* ============================== Экраны ============================== */

function cartButton(shop: Shop, lines: Line[]): Btn {
  return { text: lines.length ? `🛒 Корзина · ${countOf(lines)} шт. · ${money(totalOf(lines))}` : '🛒 Корзина пуста', callback_data: `ok:${shop.id}` };
}

function shopsScreen(shops: Shop[]): Screen {
  return { text: '🛒 <b>Заказ</b>\nВыберите магазин:', kb: { inline_keyboard: shops.map((s) => [{ text: s.name, callback_data: `o:${s.id}` }]) } };
}

async function categoriesScreen(shop: Shop, chatId: number): Promise<Screen> {
  const catalog = await catalogOf(shop);
  if (!catalog.length) {
    return { text: `🛒 <b>${escapeHtml(shop.name)}</b>\nСейчас нечего заказать — загляните позже.`, kb: { inline_keyboard: [] } };
  }
  const cats = categoriesOf(catalog);
  // Один раздел — сразу товары
  if (cats.length === 1) return productsScreen(shop, chatId, 0, 0, catalog);
  const lines = cartLines(await getCart(chatId, shop.id), catalog);
  return {
    text: `🛒 <b>${escapeHtml(shop.name)}</b>\nВыберите раздел:`,
    kb: {
      inline_keyboard: [
        ...cats.map((c, i) => [{ text: `${catName(c)} · ${catalog.filter((p) => p.category.trim() === c).length}`, callback_data: `oc:${shop.id}:${i}:0` }]),
        [cartButton(shop, lines)],
      ],
    },
  };
}

async function productsScreen(shop: Shop, chatId: number, cat: number, page: number, known?: OnlineProduct[]): Promise<Screen> {
  const catalog = known ?? (await catalogOf(shop));
  const cats = categoriesOf(catalog);
  // Раздел могли убрать, пока клиент листал, — показываем разделы заново
  if (cat < 0 || cat >= cats.length) return cats.length ? productsScreen(shop, chatId, 0, 0, catalog) : categoriesScreen(shop, chatId);
  const list = catalog.filter((p) => p.category.trim() === cats[cat]);
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const pg = Math.min(Math.max(0, page), pages - 1);
  const lines = cartLines(await getCart(chatId, shop.id), catalog);
  const inCart = new Map(lines.map((l) => [l.product.id, l.qty]));
  const nav: Btn[] = [];
  if (pages > 1) {
    nav.push({ text: pg > 0 ? '◀️' : '·', callback_data: `oc:${shop.id}:${cat}:${Math.max(0, pg - 1)}` });
    nav.push({ text: `${pg + 1} / ${pages}`, callback_data: `oc:${shop.id}:${cat}:${pg}` });
    nav.push({ text: pg < pages - 1 ? '▶️' : '·', callback_data: `oc:${shop.id}:${cat}:${Math.min(pages - 1, pg + 1)}` });
  }
  return {
    text: [
      `🛒 <b>${escapeHtml(shop.name)}</b>${cats.length > 1 ? ` · ${escapeHtml(catName(cats[cat]))}` : ''}`,
      'Нажмите на товар — он добавится в корзину. Ещё раз — ещё одна штука.',
    ].join('\n'),
    kb: {
      inline_keyboard: [
        ...list.slice(pg * PAGE, pg * PAGE + PAGE).map((p) => [
          { text: `${inCart.has(p.id) ? `✅ ${inCart.get(p.id)} × ` : ''}${cut(p.name, 34)} · ${money(p.price)}`, callback_data: `oa:${shop.id}:${p.id}:${cat}:${pg}` },
        ]),
        ...(nav.length ? [nav] : []),
        ...(cats.length > 1 ? [[{ text: '◀️ Разделы', callback_data: `o:${shop.id}` }]] : []),
        [cartButton(shop, lines)],
      ],
    },
  };
}

function linesText(lines: Line[]): string[] {
  return lines.map((l, i) => `${i + 1}. ${escapeHtml(l.product.name)} — ${l.qty} × ${money(l.product.price)} = <b>${money(l.product.price * l.qty)}</b>`);
}

async function cartScreen(shop: Shop, chatId: number): Promise<Screen> {
  const catalog = await catalogOf(shop);
  const lines = cartLines(await getCart(chatId, shop.id), catalog);
  const back = [{ text: '◀️ В каталог', callback_data: `o:${shop.id}` }];
  if (!lines.length) return { text: `🛒 <b>Корзина</b> · ${escapeHtml(shop.name)}\nПока пусто — выберите товары в каталоге.`, kb: { inline_keyboard: [back] } };
  return {
    text: [`🛒 <b>Корзина</b> · ${escapeHtml(shop.name)}`, '', ...linesText(lines), '', `Итого: <b>${money(totalOf(lines))}</b>`].join('\n'),
    kb: {
      inline_keyboard: [
        ...lines.map((l) => [
          { text: '➖', callback_data: `om:${shop.id}:${l.product.id}` },
          { text: `${cut(l.product.name, 18)} × ${l.qty}`, callback_data: `ok:${shop.id}` },
          { text: '➕', callback_data: `op:${shop.id}:${l.product.id}` },
        ]),
        [{ text: '✅ Оформить заказ', callback_data: `of:${shop.id}` }],
        [{ text: '🗑 Очистить', callback_data: `ox:${shop.id}` }, ...back],
      ],
    },
  };
}

function fulfilScreen(shop: Shop): Screen {
  return {
    text: `🛒 <b>${escapeHtml(shop.name)}</b>\nКак получите заказ?`,
    kb: {
      inline_keyboard: [
        [{ text: '🚶 Заберу сам', callback_data: `og:${shop.id}:1` }, { text: '🚚 Доставка', callback_data: `og:${shop.id}:2` }],
        [{ text: '◀️ Корзина', callback_data: `ok:${shop.id}` }],
      ],
    },
  };
}

/** Адрес прошлого заказа с доставкой в этом магазине — чтобы не набирать заново */
async function lastAddress(shop: Shop, chatId: number): Promise<string> {
  const { rows } = await withBusinessContext(shop.id, () =>
    query<{ address: string }>(
      `SELECT address FROM shop_orders WHERE tg_chat_id = $1 AND fulfillment = 'delivery' AND address <> '' ORDER BY id DESC LIMIT 1`,
      [chatId],
    ),
  );
  return rows[0]?.address ?? '';
}

async function addressScreen(shop: Shop, chatId: number): Promise<Screen> {
  const last = await lastAddress(shop, chatId);
  return {
    text: '🚚 <b>Доставка</b>\nНапишите адрес одним сообщением: улица, дом, квартира, ориентир.',
    kb: {
      inline_keyboard: [
        ...(last ? [[{ text: `📍 ${cut(last, 40)}`, callback_data: `ol:${shop.id}` }]] : []),
        [{ text: '🚶 Заберу сам', callback_data: `og:${shop.id}:1` }, { text: '◀️ Корзина', callback_data: `ok:${shop.id}` }],
      ],
    },
  };
}

async function confirmScreen(shop: Shop, chatId: number): Promise<Screen> {
  const cart = await getCart(chatId, shop.id);
  const lines = cartLines(cart, await catalogOf(shop));
  if (!lines.length) return cartScreen(shop, chatId);
  const delivery = cart.fulfillment === 'delivery' && shop.delivery;
  return {
    text: [
      `📋 <b>Проверьте заказ</b> · ${escapeHtml(shop.name)}`,
      '',
      ...linesText(lines),
      '',
      `Итого: <b>${money(totalOf(lines))}</b>`,
      delivery ? `Получение: доставка — ${escapeHtml(cart.address)}` : 'Получение: заберу сам',
      'Оплата — при получении, наличными или картой.',
    ].join('\n'),
    kb: {
      inline_keyboard: [
        [{ text: '✅ Подтвердить заказ', callback_data: `oy:${shop.id}` }],
        [{ text: '◀️ Корзина', callback_data: `ok:${shop.id}` }],
      ],
    },
  };
}

function statusText(o: { status: string; fulfillment: string; delivery_status: string | null }): string {
  if (o.status === 'cancelled') return '❌ отменён';
  if (o.status === 'open') return '⏳ принят, оплата при получении';
  if (o.fulfillment !== 'delivery') return '✅ оплачен';
  if (o.delivery_status === 'out') return '🚚 у курьера';
  if (o.delivery_status === 'done') return '📦 вручён';
  return '✅ оплачен, готовится к отправке';
}

interface MyOrder {
  id: number;
  business_id: number;
  business_name: string;
  status: string;
  fulfillment: string;
  delivery_status: string | null;
  created_at: Date;
  amount: string;
}

/** Последние заказы клиента из бота во всех магазинах */
export async function myOrdersScreen(link: TelegramLink): Promise<Screen> {
  const { rows } = await asSystem(() =>
    query<MyOrder>(
      `SELECT o.id, o.business_id, COALESCE(NULLIF(bs.name, ''), c.name) AS business_name, o.status, o.fulfillment, o.delivery_status, o.created_at,
              COALESCE(o.total, (SELECT SUM(i.price * i.qty) FROM shop_order_items i WHERE i.order_id = o.id), 0) AS amount
       FROM shop_orders o JOIN businesses c ON c.id = o.business_id JOIN business_settings bs ON bs.business_id = o.business_id
       WHERE o.tg_chat_id = $1 ORDER BY o.id DESC LIMIT 5`,
      [link.chat_id],
    ),
  );
  const again = [{ text: '🛒 Заказать', callback_data: 'o' }];
  if (!rows.length) return { text: '📦 <b>Мои заказы</b>\nЗаказов пока нет.', kb: { inline_keyboard: [again] } };
  const day = (d: Date) => new Date(d).toLocaleDateString('ru-RU', { timeZone: 'Asia/Tashkent', day: 'numeric', month: 'long' });
  return {
    text: [
      '📦 <b>Мои заказы</b>',
      ...rows.map((o) => `№${o.id} · ${escapeHtml(o.business_name)} · ${day(o.created_at)}\n${money(Number(o.amount))} — ${statusText(o)}`),
    ].join('\n\n'),
    kb: {
      inline_keyboard: [
        ...rows
          .filter((o) => o.status === 'open' && o.delivery_status !== 'out')
          .map((o) => [{ text: `❌ Отменить №${o.id}`, callback_data: `oz:${o.business_id}:${o.id}` }]),
        again,
      ],
    },
  };
}

/* ============================== Действия ============================== */

async function edit(chatId: number, messageId: number | undefined, s: Screen) {
  if (messageId) {
    const r = await tg('editMessageText', { chat_id: chatId, message_id: messageId, text: s.text, parse_mode: 'HTML', reply_markup: s.kb });
    // «Сообщение не изменилось» — тоже успех: экран уже такой
    if (r.ok || /not modified/i.test(r.description ?? '')) return;
  }
  await tg('sendMessage', { chat_id: chatId, text: s.text, parse_mode: 'HTML', reply_markup: s.kb });
}

/** Открыть каталог: один магазин — сразу разделы, несколько — выбор магазина */
export async function startShop(chatId: number, link: TelegramLink, shopId?: number, messageId?: number): Promise<void> {
  if (shopId) {
    const s = await shopById(shopId);
    if (s) return edit(chatId, messageId, await categoriesScreen(s, chatId));
  }
  const shops = await shopsFor(link);
  if (!shops.length) {
    await edit(chatId, messageId, {
      text: 'Пока нет магазинов, где можно заказать через бота. Попросите в магазине ссылку для заказа — она откроет бота сразу на его каталоге.',
      kb: { inline_keyboard: [] },
    });
    return;
  }
  if (shops.length === 1) return edit(chatId, messageId, await categoriesScreen(shops[0], chatId));
  return edit(chatId, messageId, shopsScreen(shops));
}

/** Новый заказ — тем, кто управляет бизнесом и подключил Telegram владельца */
async function notifyManagers(shop: Shop, order: ShopOrderView): Promise<void> {
  const { rows } = await asSystem(() =>
    query<{ chat_id: string }>(
      `SELECT DISTINCT ot.chat_id::text AS chat_id FROM users u JOIN owner_telegram ot ON ot.account_id = COALESCE(u.account_id, u.id)
       WHERE u.business_id = $1 AND u.is_active AND u.role IN ('owner', 'admin') AND ot.chat_id IS NOT NULL`,
      [shop.id],
    ),
  );
  if (!rows.length) return;
  const text = [
    `🛒 <b>Новый заказ №${order.id}</b> · ${escapeHtml(shop.name)}`,
    '',
    ...order.items.map((i) => `${escapeHtml(i.name)} × ${i.qty}`),
    '',
    `Итого: <b>${money(order.total)}</b>`,
    order.fulfillment === 'delivery' ? `Доставка: ${escapeHtml(order.address)}` : 'Самовывоз',
    `Клиент: ${escapeHtml(order.customerName || 'без имени')}${order.phone ? `, ${escapeHtml(order.phone)}` : ''}`,
    'Заказ ждёт в разделе «Магазин».',
  ].join('\n');
  for (const r of rows) await tg('sendMessage', { chat_id: r.chat_id, text, parse_mode: 'HTML' });
}

async function placeOrder(shop: Shop, chatId: number, messageId: number | undefined, link: TelegramLink): Promise<string> {
  const cart = await getCart(chatId, shop.id);
  const lines = cartLines(cart, await catalogOf(shop));
  if (!lines.length) {
    await edit(chatId, messageId, await cartScreen(shop, chatId));
    return 'Корзина пуста';
  }
  const delivery = cart.fulfillment === 'delivery' && shop.delivery;
  if (delivery && cart.address.trim().length < 4) {
    await saveCart(chatId, shop.id, { ...cart, awaiting: 'address' });
    await edit(chatId, messageId, await addressScreen(shop, chatId));
    return 'Напишите адрес доставки';
  }
  let order: ShopOrderView;
  try {
    order = await withBusinessContext(shop.id, () =>
      createOnlineOrder(
        {
          chatId,
          phone: link.phone,
          customerName: link.first_name || 'Клиент Telegram',
          items: lines.map((l) => ({ productId: l.product.id, qty: l.qty })),
          fulfillment: delivery ? 'delivery' : 'pickup',
          address: delivery ? cart.address.trim() : '',
        },
        shop.delivery,
      ),
    );
    // Запрос от бота идёт без сотрудника: бизнес для живых данных — явно («Магазин» и «Доставка» покажут заказ сразу)
    liveShop(shop.id);
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    // Товар успели раскупить или заказов слишком много — показываем корзину по свежему каталогу
    await edit(chatId, messageId, await cartScreen(shop, chatId));
    return cut(err.message, 190);
  }
  await clearCart(chatId, shop.id);
  await edit(chatId, messageId, {
    text: [
      `✅ <b>Заказ №${order.id} принят</b> · ${escapeHtml(shop.name)}`,
      '',
      ...order.items.map((i) => `${escapeHtml(i.name)} × ${i.qty}`),
      '',
      `Итого: <b>${money(order.total)}</b>`,
      order.fulfillment === 'delivery' ? `Доставка: ${escapeHtml(order.address)}` : 'Заберёте сами',
      'Оплата — при получении. Сообщим здесь, когда заказ будет оплачен или отправлен.',
    ].join('\n'),
    kb: { inline_keyboard: [[{ text: '📦 Мои заказы', callback_data: 'oo' }]] },
  });
  await notifyManagers(shop, order).catch(() => {});
  return `Заказ №${order.id} принят`;
}

const KINDS = ['o', 'oc', 'oa', 'ok', 'op', 'om', 'ox', 'of', 'og', 'ol', 'ov', 'oy', 'oo', 'oz', 'ozy'];

/**
 * Кнопки заказа. Возвращает текст всплывающей подсказки ('' — без неё) или null, если кнопка не про заказ.
 */
export async function onShopCallback(chatId: number, messageId: number | undefined, data: string, link: TelegramLink): Promise<string | null> {
  const [kind, ...p] = data.split(':');
  if (!KINDS.includes(kind)) return null;
  const n = p.map(Number);
  if (n.some((x) => !Number.isSafeInteger(x) || x < 0)) return '';
  if (kind === 'oo') {
    await edit(chatId, messageId, await myOrdersScreen(link));
    return '';
  }
  if (kind === 'o' && !p.length) {
    await startShop(chatId, link, undefined, messageId);
    return '';
  }
  // Отменить свой заказ можно и после того, как магазин выключил приём заказов через бота
  if (kind === 'oz') {
    await edit(chatId, messageId, {
      text: `Отменить заказ №${n[1]}?`,
      kb: { inline_keyboard: [[{ text: 'Да, отменить', callback_data: `ozy:${n[0]}:${n[1]}` }, { text: 'Нет', callback_data: 'oo' }]] },
    });
    return '';
  }
  if (kind === 'ozy') {
    let note = `Заказ №${n[1]} отменён`;
    try {
      await withBusinessContext(n[0], () => cancelOnlineOrder(n[1], chatId));
      liveShop(n[0]);
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      note = cut(err.message, 190);
    }
    await edit(chatId, messageId, await myOrdersScreen(link));
    return note;
  }

  const shop = await shopById(n[0]);
  if (!shop) {
    await edit(chatId, messageId, { text: 'Этот магазин сейчас не принимает заказы через бота.', kb: { inline_keyboard: [] } });
    return '';
  }
  await rememberPlace(chatId, 'shop', shop.id);
  const show = async (s: Screen | Promise<Screen>, note = '') => {
    await edit(chatId, messageId, await s);
    return note;
  };

  switch (kind) {
    case 'o':
      return show(categoriesScreen(shop, chatId));
    case 'oc':
      return show(productsScreen(shop, chatId, n[1] ?? 0, n[2] ?? 0));
    case 'ok':
      return show(cartScreen(shop, chatId));
    case 'oa':
    case 'op':
    case 'om': {
      const catalog = await catalogOf(shop);
      const product = catalog.find((x) => x.id === n[1]);
      const cart = await getCart(chatId, shop.id);
      // Корзину пересобираем по каталогу: исчезнувшие товары в ней не остаются
      const items = cartLines(cart, catalog).map((l) => ({ productId: l.product.id, qty: l.qty }));
      const cur = items.find((i) => i.productId === n[1]);
      let note = '';
      if (kind === 'om') {
        if (cur) cur.qty -= 1;
      } else if (!product) {
        note = 'Этого товара уже нет в наличии';
      } else if (!cur && items.length >= MAX_LINES) {
        note = `В одном заказе — до ${MAX_LINES} разных товаров`;
      } else if ((cur?.qty ?? 0) >= Math.min(product.stock ?? MAX_QTY, MAX_QTY)) {
        note = product.stock !== null && product.stock < MAX_QTY ? `В наличии только ${product.stock} шт.` : `Не больше ${MAX_QTY} шт. одного товара`;
      } else if (cur) {
        cur.qty += 1;
        note = `${cut(product.name, 40)} × ${cur.qty}`;
      } else {
        items.push({ productId: product.id, qty: 1 });
        note = `Добавлено: ${cut(product.name, 40)}`;
      }
      await saveCart(chatId, shop.id, { ...cart, items: items.filter((i) => i.qty > 0), awaiting: '' });
      return show(kind === 'oa' ? productsScreen(shop, chatId, n[2] ?? 0, n[3] ?? 0, catalog) : cartScreen(shop, chatId), note);
    }
    case 'ox':
      await clearCart(chatId, shop.id);
      return show(cartScreen(shop, chatId), 'Корзина очищена');
    case 'of': {
      const cart = await getCart(chatId, shop.id);
      if (!cartLines(cart, await catalogOf(shop)).length) return show(cartScreen(shop, chatId), 'Корзина пуста');
      if (shop.delivery) return show(fulfilScreen(shop));
      await saveCart(chatId, shop.id, { ...cart, fulfillment: 'pickup', awaiting: '' });
      return show(confirmScreen(shop, chatId));
    }
    case 'og': {
      const cart = await getCart(chatId, shop.id);
      if (n[1] === 2 && shop.delivery) {
        await saveCart(chatId, shop.id, { ...cart, fulfillment: 'delivery', awaiting: 'address' });
        return show(addressScreen(shop, chatId));
      }
      await saveCart(chatId, shop.id, { ...cart, fulfillment: 'pickup', awaiting: '' });
      return show(confirmScreen(shop, chatId));
    }
    case 'ol': {
      const cart = await getCart(chatId, shop.id);
      const last = await lastAddress(shop, chatId);
      if (!last) return show(addressScreen(shop, chatId));
      await saveCart(chatId, shop.id, { ...cart, fulfillment: 'delivery', address: last, awaiting: '' });
      return show(confirmScreen(shop, chatId));
    }
    case 'ov':
      return show(confirmScreen(shop, chatId));
    case 'oy':
      return placeOrder(shop, chatId, messageId, link);
    default:
      return '';
  }
}

/**
 * Обычный текст от клиента: если бот ждёт адрес доставки — это он. Возвращает true, если текст принят.
 */
export async function onShopText(chatId: number, text: string): Promise<boolean> {
  const { rows } = await asSystem(() =>
    query<{ business_id: number }>(`SELECT business_id FROM telegram_carts WHERE chat_id = $1 AND awaiting = 'address' ORDER BY updated_at DESC LIMIT 1`, [chatId]),
  );
  if (!rows[0]) return false;
  const shop = await shopById(rows[0].business_id);
  if (!shop) return false;
  const address = text.replace(/\s+/g, ' ').trim();
  if (address.length < 4 || address.length > 200) {
    await tg('sendMessage', { chat_id: chatId, text: 'Напишите адрес подробнее: улица, дом, ориентир (до 200 символов).' });
    return true;
  }
  const cart = await getCart(chatId, shop.id);
  await saveCart(chatId, shop.id, { ...cart, fulfillment: 'delivery', address, awaiting: '' });
  await edit(chatId, undefined, await confirmScreen(shop, chatId));
  return true;
}

/** Магазин оплатил, отправил, вручил или отменил заказ — сообщаем клиенту, если он на связи в боте */
export async function notifyShopOrder(orderId: number, event: 'paid' | 'out' | 'done' | 'cancelled'): Promise<void> {
  // Привязки к боту видны только в системном режиме
  const o = await asSystem(async () =>
    (await query<{ chat_id: string | null; business_name: string; modules: string[]; total: string; fulfillment: string; address: string; cancel_reason: string }>(
      `SELECT COALESCE(o.tg_chat_id, (SELECT l.chat_id FROM telegram_links l WHERE l.phone = NULLIF(o.phone, '') AND l.blocked_at IS NULL ORDER BY l.linked_at DESC LIMIT 1))::text AS chat_id,
              COALESCE(NULLIF(bs.name, ''), '') AS business_name, bs.modules, o.fulfillment, o.address, o.cancel_reason,
              COALESCE(o.total, (SELECT SUM(i.price * i.qty) FROM shop_order_items i WHERE i.order_id = o.id), 0) AS total
       FROM shop_orders o JOIN business_settings bs ON bs.business_id = o.business_id WHERE o.id = $1`,
      [orderId],
    )).rows[0],
  ).catch(() => null);
  if (!o?.chat_id || !o.modules.includes('telegram')) return;
  const head = `<b>${escapeHtml(o.business_name)}</b>\n`;
  const text =
    event === 'paid'
      ? `✅ ${head}Заказ №${orderId} оплачен: ${money(Number(o.total))}.${o.fulfillment === 'delivery' ? ` Привезём по адресу: ${escapeHtml(o.address)}.` : ' Спасибо за покупку!'}`
      : event === 'out'
        ? `🚚 ${head}Заказ №${orderId} передан курьеру.`
        : event === 'done'
          ? `📦 ${head}Заказ №${orderId} вручён. Спасибо за покупку!`
          : `❌ ${head}Заказ №${orderId} отменён магазином.${o.cancel_reason ? ` Причина: ${escapeHtml(o.cancel_reason)}.` : ''}`;
  await tg('sendMessage', { chat_id: o.chat_id, text, parse_mode: 'HTML' });
}

const BTN_SHOP = '🛒 Заказать';
const BTN_ORDERS = '📦 Мои заказы';

/** Раздел бота «Заказ из каталога»: ссылка магазина t.me/бот?start=m<номер>, корзина, самовывоз или доставка */
export const shopBot: BotSection = {
  module: 'shop',
  menu: async (link) => ((await shopsFor(link)).length ? [BTN_SHOP, BTN_ORDERS] : null),
  commands: [
    { cmd: '/shop', button: BTN_SHOP, run: (chatId, link) => startShop(chatId, link) },
    {
      cmd: '/orders',
      button: BTN_ORDERS,
      run: async (chatId, link) => {
        const sc = await myOrdersScreen(link);
        await send(chatId, sc.text, { reply_markup: sc.kb });
      },
    },
  ],
  deepLink: {
    prefix: 'm',
    find: shopById,
    welcome: (name) => [
      `👋 Здравствуйте! Здесь можно заказать в «${name}»: выбрать товары, самовывоз или доставку.`,
      '',
      'Нажмите «📱 Поделиться номером» внизу — по номеру магазин свяжется с вами по заказу.',
      'Номер нужен только для этого и никому не передаётся.',
    ],
    hello: (name) => `Заказ в «${name}».`,
    unavailable: 'Этот магазин сейчас не принимает заказы через бота.',
    remember: (chatId, id) => rememberPlace(chatId, 'shop', id),
    start: (chatId, link, id) => startShop(chatId, link, id),
  },
  // Разделы, товары, корзина, оформление, «Мои заказы»
  callback: onShopCallback,
  // Бот ждал адрес доставки — этот текст и есть адрес
  text: onShopText,
  help: [`${BTN_SHOP} — заказ из каталога магазина или кафе: самовывоз или доставка`, `${BTN_ORDERS} — что с вашими заказами; отменить, пока заказ не оплачен`],
};
