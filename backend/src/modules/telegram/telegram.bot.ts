import { asSystem, query } from '../../db/pool.js';
import { normalizePhone } from '../../core/phone.js';
import { escapeHtml, tg } from './telegram.api.js';
import { customersByPhone, debtsByPhone, lastLedgerId, ledgerByPhone } from './telegram.data.js';
import { myVisitsScreen, onBookingCallback, rememberSalon, salonById, salonsFor, startBooking } from './telegram.booking.js';
import { confirmHotelArrival, hasHotelStay, myStayScreen } from './telegram.hotel.js';
import { myOrdersScreen, onShopCallback, onShopText, rememberShop, shopById, shopsFor, startShop } from './telegram.shop.js';
import { BTN_OWNER_TODAY, OWNER_KB, claimOwnerLink, ownerByChat, ownerSummaryText } from './telegram.owner.js';
import { businessLocalNow } from '../../core/clock.js';
import { DEFAULT_WEEKLY_DOW, DOW, HOURS, debtsText, formatPhone, historyText, notifyText } from './telegram.copy.js';

/**
 * Бот для клиентов клуба: «Мои долги», «История», «Уведомления».
 * Номер клиент присылает кнопкой «Поделиться номером» — Telegram подтверждает, что номер его,
 * чужой контакт не принимаем. По номеру клиент видит только свои записи.
 */

export interface TelegramLink {
  chat_id: string;
  tg_user_id: string;
  phone: string;
  first_name: string;
  notify_weekly: boolean;
  weekly_dow: number;
  notify_monthly: boolean;
  notify_due: boolean;
  notify_changes: boolean;
  notify_hour: number;
  last_weekly_on: string | null;
  last_monthly_on: string | null;
  last_due_on: string | null;
  last_ledger_id: string;
  blocked_at: Date | null;
  /** Салоны, куда клиент пришёл по ссылке записи */
  salon_ids: number[];
  /** Магазины, куда клиент пришёл по ссылке заказа */
  shop_ids: number[];
}

const LINK_COLS = `chat_id, tg_user_id, phone, first_name, notify_weekly, weekly_dow, notify_monthly, notify_due, notify_changes,
  notify_hour, last_weekly_on::text, last_monthly_on::text, last_due_on::text, last_ledger_id, blocked_at, salon_ids, shop_ids`;

export function getLink(chatId: number | string): Promise<TelegramLink | null> {
  return asSystem(async () => (await query<TelegramLink>(`SELECT ${LINK_COLS} FROM telegram_links WHERE chat_id = $1`, [chatId])).rows[0] ?? null);
}

export function allActiveLinks(): Promise<TelegramLink[]> {
  return asSystem(async () => (await query<TelegramLink>(`SELECT ${LINK_COLS} FROM telegram_links WHERE blocked_at IS NULL ORDER BY chat_id`)).rows);
}

export function updateLink(chatId: number | string, fields: Record<string, unknown>): Promise<void> {
  const keys = Object.keys(fields);
  if (!keys.length) return Promise.resolve();
  return asSystem(async () => {
    await query(`UPDATE telegram_links SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE chat_id = $1`, [chatId, ...keys.map((k) => fields[k])]);
  });
}

const BTN_DEBTS = '💰 Мои долги';
const BTN_HISTORY = '📜 История';
const BTN_NOTIFY = '🔔 Уведомления';
const BTN_HELP = 'ℹ️ Помощь';
const BTN_BOOK = '✂️ Записаться';
const BTN_MY = '📅 Мои записи';
const BTN_STAY = '🏨 Моё проживание';
const BTN_SHOP = '🛒 Заказать';
const BTN_ORDERS = '📦 Мои заказы';

/**
 * Разделы других модулей в меню клиента (учебный центр — «📚 Учёба» для родителя): кнопка появляется,
 * если по номеру клиента в разделе что-то есть. Раздел регистрируется сам — бот не тянет к себе чужие модули.
 */
export interface BotSection {
  button: string;
  has: (phone: string) => Promise<boolean>;
  screen: (phone: string) => Promise<string>;
}
const sections: BotSection[] = [];

export function registerBotSection(section: BotSection): void {
  if (!sections.some((x) => x.button === section.button)) sections.push(section);
}

async function menuFor(link: TelegramLink) {
  const rows: Array<Array<{ text: string }>> = [];
  for (const sec of sections) if (link.phone && (await sec.has(link.phone).catch(() => false))) rows.push([{ text: sec.button }]);
  if ((await salonsFor(link)).length) rows.push([{ text: BTN_BOOK }, { text: BTN_MY }]);
  if ((await shopsFor(link)).length) rows.push([{ text: BTN_SHOP }, { text: BTN_ORDERS }]);
  if (await hasHotelStay(link.phone)) rows.push([{ text: BTN_STAY }]);
  rows.push([{ text: BTN_DEBTS }, { text: BTN_HISTORY }], [{ text: BTN_NOTIFY }, { text: BTN_HELP }]);
  return { keyboard: rows, resize_keyboard: true, is_persistent: true };
}

/** Пришёл по ссылке записи, но номер ещё не привязан: помним салон до «Поделиться номером» */
const pendingSalon = new Map<number, number>();
/** То же для ссылки заказа из магазина */
const pendingShop = new Map<number, number>();
const CONTACT_KB = {
  keyboard: [[{ text: '📱 Поделиться номером', request_contact: true }]],
  resize_keyboard: true,
  one_time_keyboard: true,
};

function notifyKeyboard(l: TelegramLink) {
  const box = (v: boolean) => (v ? '✅' : '⬜️');
  return {
    inline_keyboard: [
      [
        { text: `${box(l.notify_weekly)} Каждую неделю`, callback_data: 'n:weekly' },
        { text: `📅 ${DOW[l.weekly_dow - 1]}`, callback_data: 'n:dow' },
      ],
      [{ text: `${box(l.notify_monthly)} В конце месяца`, callback_data: 'n:monthly' }],
      [{ text: `${box(l.notify_due)} За день до срока возврата`, callback_data: 'n:due' }],
      [{ text: `${box(l.notify_changes)} При новом долге или оплате`, callback_data: 'n:changes' }],
      [{ text: `🕙 Время: ${l.notify_hour}:00`, callback_data: 'n:hour' }],
      [
        { text: '↩️ Как было', callback_data: 'n:reset' },
        { text: '🔕 Выключить всё', callback_data: 'n:off' },
      ],
    ],
  };
}

const HELP_TEXT = [
  'ℹ️ <b>Что умеет бот</b>',
  '',
  `${BTN_DEBTS} — сколько вы должны в каждом клубе и до какого числа вернуть`,
  `${BTN_HISTORY} — когда брали в долг и когда платили`,
  `${BTN_NOTIFY} — когда присылать напоминания`,
  `${BTN_BOOK} — запись в салон: услуга, мастер, день и время`,
  `${BTN_MY} — ваши записи; отменить, если не получается прийти`,
  `${BTN_SHOP} — заказ из каталога магазина или кафе: самовывоз или доставка`,
  `${BTN_ORDERS} — что с вашими заказами; отменить, пока заказ не оплачен`,
  '',
  'Данные берутся из кассы клуба. Если что-то не так — скажите кассиру или администратору.',
].join('\n');

/* ============================== Отправка ============================== */

/** Отправить сообщение; если клиент заблокировал бота — помечаем и больше не пишем */
export async function send(chatId: number | string, text: string, extra: Record<string, unknown> = {}): Promise<boolean> {
  const r = await tg('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
  if (!r.ok && r.error_code === 403) await updateLink(chatId, { blocked_at: new Date() });
  return r.ok;
}

/* ============================== Обработка ============================== */

interface TgUser {
  id: number;
  first_name?: string;
}
interface TgMessage {
  message_id: number;
  chat: { id: number; type: string };
  from?: TgUser;
  text?: string;
  contact?: { phone_number: string; user_id?: number; first_name?: string };
}
interface TgCallback {
  id: string;
  from: TgUser;
  data?: string;
  message?: TgMessage;
}
export interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  callback_query?: TgCallback;
}

async function welcome(chatId: number, salonName?: string, shopName?: string) {
  if (shopName) {
    await send(
      chatId,
      [
        `👋 Здравствуйте! Здесь можно заказать в «${escapeHtml(shopName)}»: выбрать товары, самовывоз или доставку.`,
        '',
        'Нажмите «📱 Поделиться номером» внизу — по номеру магазин свяжется с вами по заказу.',
        'Номер нужен только для этого и никому не передаётся.',
      ].join('\n'),
      { reply_markup: CONTACT_KB },
    );
    return;
  }
  if (salonName) {
    await send(
      chatId,
      [
        `👋 Здравствуйте! Здесь можно записаться в «${escapeHtml(salonName)}» и получить напоминание перед визитом.`,
        '',
        'Нажмите «📱 Поделиться номером» внизу — по номеру салон узнает вас и сможет связаться.',
        'Номер нужен только для этого и никому не передаётся.',
      ].join('\n'),
      { reply_markup: CONTACT_KB },
    );
    return;
  }
  await send(
    chatId,
    [
      '👋 Здравствуйте! Это бот клуба: здесь видно ваши долги, историю оплат и приходят напоминания.',
      '',
      'Нажмите «📱 Поделиться номером» внизу — по номеру найдём вас в базе клуба.',
      'Номер нужен только для этого и никому не передаётся.',
    ].join('\n'),
    { reply_markup: CONTACT_KB },
  );
}

async function showDebts(chatId: number, link: TelegramLink) {
  await send(chatId, debtsText(await debtsByPhone(link.phone), link.phone), { reply_markup: await menuFor(link) });
}

async function showHistory(chatId: number, link: TelegramLink) {
  await send(chatId, historyText(await ledgerByPhone(link.phone, { limit: 15 })), { reply_markup: await menuFor(link) });
}

async function onContact(m: TgMessage) {
  const c = m.contact!;
  if (!m.from || c.user_id !== m.from.id) {
    await send(m.chat.id, 'Пришлите, пожалуйста, свой номер — кнопкой «📱 Поделиться номером» внизу. Чужой контакт не подойдёт.', { reply_markup: CONTACT_KB });
    return;
  }
  let phone: string;
  try {
    phone = normalizePhone(c.phone_number);
  } catch {
    await send(m.chat.id, 'Пока бот работает только с номерами Узбекистана (+998).', { reply_markup: { remove_keyboard: true } });
    return;
  }
  const lastId = await lastLedgerId(phone);
  await asSystem(async () => {
    await query(
      `INSERT INTO telegram_links (chat_id, tg_user_id, phone, first_name, last_ledger_id)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (chat_id) DO UPDATE SET tg_user_id = EXCLUDED.tg_user_id, phone = EXCLUDED.phone,
         first_name = EXCLUDED.first_name, blocked_at = NULL,
         last_ledger_id = CASE WHEN telegram_links.phone = EXCLUDED.phone THEN telegram_links.last_ledger_id ELSE EXCLUDED.last_ledger_id END,
         linked_at = CASE WHEN telegram_links.phone = EXCLUDED.phone THEN telegram_links.linked_at ELSE now() END`,
      [m.chat.id, m.from!.id, phone, (c.first_name ?? m.from!.first_name ?? '').slice(0, 100), lastId],
    );
  });
  const found = await customersByPhone(phone);
  const head = found.length
    ? `✅ Готово! Номер ${formatPhone(phone)} привязан. Нашли вас: ${found.map((f) => `${escapeHtml(f.name)} (${escapeHtml(f.business_name)})`).join(', ')}.`
    : `✅ Номер ${formatPhone(phone)} привязан.`;
  // Пришёл по ссылке записи в салон — сразу к записи
  const salonId = pendingSalon.get(m.chat.id);
  pendingSalon.delete(m.chat.id);
  if (salonId) await rememberSalon(m.chat.id, salonId);
  // Пришёл по ссылке заказа из магазина — сразу к каталогу
  const shopId = pendingShop.get(m.chat.id);
  pendingShop.delete(m.chat.id);
  if (shopId) await rememberShop(m.chat.id, shopId);
  const link = (await getLink(m.chat.id))!;
  const menu = await menuFor(link);
  await send(m.chat.id, head, { reply_markup: menu });
  if (salonId) {
    await startBooking(m.chat.id, link, salonId);
    return;
  }
  if (shopId) {
    await startShop(m.chat.id, link, shopId);
    return;
  }
  await send(m.chat.id, debtsText(await debtsByPhone(phone), phone), { reply_markup: menu });
  if (found.length) {
    await send(m.chat.id, 'Напоминания включены: по воскресеньям в 10:00, в конце месяца, за день до срока и при каждом новом долге или оплате. Изменить — «🔔 Уведомления».');
  }
}

async function onCallback(cq: TgCallback) {
  const chatId = cq.message?.chat.id;
  const answer = (text?: string) => tg('answerCallbackQuery', { callback_query_id: cq.id, ...(text ? { text } : {}) });
  if (!chatId) return answer();
  const link = await getLink(chatId);
  if (!link) {
    await answer('Сначала поделитесь номером — /start');
    return;
  }
  const data = cq.data ?? '';
  if (data === 'unlink') {
    await answer();
    await send(chatId, 'Отвязать номер? Бот перестанет показывать долги и присылать напоминания.', {
      reply_markup: { inline_keyboard: [[{ text: 'Да, отвязать', callback_data: 'unlink:yes' }, { text: 'Нет', callback_data: 'unlink:no' }]] },
    });
    return;
  }
  if (data === 'unlink:yes') {
    await asSystem(async () => {
      await query('DELETE FROM telegram_links WHERE chat_id = $1', [chatId]);
    });
    await answer('Номер отвязан');
    await send(chatId, 'Номер отвязан. Чтобы снова видеть долги — нажмите /start.', { reply_markup: { remove_keyboard: true } });
    return;
  }
  if (data === 'unlink:no') return answer('Хорошо, всё остаётся как было');
  // Запись в салон: выбор услуги, мастера, дня, времени; «Приду» и «Отменить» из напоминания
  if (data.startsWith('hi:')) {
    const [, business, stay] = data.split(':');
    const text = await confirmHotelArrival(Number(stay), Number(business), link.phone);
    return answer(text);
  }
  // Заказ из каталога: разделы, товары, корзина, оформление, «Мои заказы»
  const shopNote = await onShopCallback(chatId, cq.message?.message_id, data, link);
  if (shopNote !== null) return answer(shopNote || undefined);
  const booking = await onBookingCallback(chatId, cq.message?.message_id, data, link);
  if (booking !== null) return answer(booking || undefined);
  if (!data.startsWith('n:')) return answer();

  const fields: Record<string, unknown> = {};
  switch (data) {
    case 'n:weekly':
      fields.notify_weekly = !link.notify_weekly;
      break;
    case 'n:dow':
      fields.weekly_dow = (link.weekly_dow % 7) + 1;
      fields.notify_weekly = true;
      break;
    case 'n:monthly':
      fields.notify_monthly = !link.notify_monthly;
      break;
    case 'n:due':
      fields.notify_due = !link.notify_due;
      break;
    case 'n:changes':
      fields.notify_changes = !link.notify_changes;
      // Включили заново — не присылаем всё, что накопилось, пока было выключено
      if (!link.notify_changes) fields.last_ledger_id = await lastLedgerId(link.phone);
      break;
    case 'n:hour':
      fields.notify_hour = HOURS[(HOURS.indexOf(link.notify_hour) + 1) % HOURS.length] ?? 10;
      break;
    case 'n:reset':
      Object.assign(fields, { notify_weekly: true, weekly_dow: DEFAULT_WEEKLY_DOW, notify_monthly: true, notify_due: true, notify_changes: true, notify_hour: 10 });
      if (!link.notify_changes) fields.last_ledger_id = await lastLedgerId(link.phone);
      break;
    case 'n:off':
      Object.assign(fields, { notify_weekly: false, notify_monthly: false, notify_due: false, notify_changes: false });
      break;
    default:
      return answer();
  }
  await updateLink(chatId, fields);
  const fresh = (await getLink(chatId))!;
  await answer('Сохранено');
  if (cq.message) {
    await tg('editMessageText', {
      chat_id: chatId,
      message_id: cq.message.message_id,
      text: notifyText(fresh),
      parse_mode: 'HTML',
      reply_markup: notifyKeyboard(fresh),
    });
  }
}

/** Входящее обновление от Telegram (вебхук) */
export async function handleUpdate(u: TgUpdate): Promise<void> {
  if (u.callback_query) {
    await onCallback(u.callback_query);
    return;
  }
  const m = u.message;
  // Только личные сообщения: в группах бот долги не показывает
  if (!m || m.chat.type !== 'private') return;
  if (m.contact) return onContact(m);

  const text = (m.text ?? '').trim();
  const cmd = text.split(/[\s@]/)[0].toLowerCase();
  // Ссылка записи салона: t.me/бот?start=s<id>
  const payload = cmd === '/start' ? (text.split(/\s+/)[1] ?? '') : '';
  const salonId = /^s\d{1,9}$/.test(payload) ? Number(payload.slice(1)) : null;
  // Ссылка заказа магазина: t.me/бот?start=m<id>
  const shopId = /^m\d{1,9}$/.test(payload) ? Number(payload.slice(1)) : null;

  // Владелец: привязка по одноразовой ссылке из приложения и «Итоги сегодня»
  if (/^u[0-9a-f]{32}$/.test(payload)) {
    const ok = await claimOwnerLink(payload.slice(1), m.chat.id, m.from?.first_name ?? '');
    await send(
      m.chat.id,
      ok
        ? '✅ Готово! Каждый вечер сюда будут приходить итоги дня по вашим бизнесам. Сводку прямо сейчас — кнопкой внизу.'
        : 'Ссылка устарела или уже использована. Откройте в приложении «Аккаунт» → «Telegram» и нажмите «Подключить» ещё раз.',
      ok ? { reply_markup: OWNER_KB } : {},
    );
    return;
  }
  if (cmd === '/today' || text === BTN_OWNER_TODAY) {
    const owner = await ownerByChat(m.chat.id);
    if (owner) {
      const body = await ownerSummaryText(owner.account_id, businessLocalNow().date, 'Сегодня, на сейчас');
      await send(m.chat.id, body ?? 'Нет бизнесов, где у вас есть доступ к отчётам.', { reply_markup: OWNER_KB });
      return;
    }
  }
  const salon = salonId ? await salonById(salonId) : null;
  const shop = shopId ? await shopById(shopId) : null;
  const link = await getLink(m.chat.id);
  if (!link) {
    if (salon) pendingSalon.set(m.chat.id, salon.id);
    if (shop) pendingShop.set(m.chat.id, shop.id);
    return welcome(m.chat.id, salon?.name, shop?.name);
  }
  if (link.blocked_at) await updateLink(m.chat.id, { blocked_at: null });

  if (cmd === '/start') {
    if (salon) {
      await rememberSalon(m.chat.id, salon.id);
      const fresh = (await getLink(m.chat.id))!;
      await send(m.chat.id, `Здравствуйте${link.first_name ? `, ${escapeHtml(link.first_name)}` : ''}! Запись в «${escapeHtml(salon.name)}».`, { reply_markup: await menuFor(fresh) });
      return startBooking(m.chat.id, fresh, salon.id);
    }
    if (shop) {
      await rememberShop(m.chat.id, shop.id);
      const fresh = (await getLink(m.chat.id))!;
      await send(m.chat.id, `Здравствуйте${link.first_name ? `, ${escapeHtml(link.first_name)}` : ''}! Заказ в «${escapeHtml(shop.name)}».`, { reply_markup: await menuFor(fresh) });
      return startShop(m.chat.id, fresh, shop.id);
    }
    if (salonId) await send(m.chat.id, 'Этот салон сейчас не принимает запись через бота.');
    if (shopId) await send(m.chat.id, 'Этот магазин сейчас не принимает заказы через бота.');
    await send(m.chat.id, `С возвращением${link.first_name ? `, ${escapeHtml(link.first_name)}` : ''}! Номер ${formatPhone(link.phone)}.`, { reply_markup: await menuFor(link) });
    return showDebts(m.chat.id, link);
  }
  if (cmd === '/book' || text === BTN_BOOK) return startBooking(m.chat.id, link);
  if (cmd === '/shop' || text === BTN_SHOP) return startShop(m.chat.id, link);
  if (cmd === '/orders' || text === BTN_ORDERS) {
    const s = await myOrdersScreen(link);
    await send(m.chat.id, s.text, { reply_markup: s.kb });
    return;
  }
  if (cmd === '/stay' || text === BTN_STAY) {
    const s = await myStayScreen(link);
    await send(m.chat.id, s.text, { reply_markup: s.kb });
    return;
  }
  if (cmd === '/visits' || text === BTN_MY) {
    const s = await myVisitsScreen(link);
    await send(m.chat.id, s.text, { reply_markup: s.kb });
    return;
  }
  const section = sections.find((x) => x.button === text);
  if (section) {
    await send(m.chat.id, await section.screen(link.phone));
    return;
  }
  if (cmd === '/debts' || text === BTN_DEBTS) return showDebts(m.chat.id, link);
  if (cmd === '/history' || text === BTN_HISTORY) return showHistory(m.chat.id, link);
  if (cmd === '/notify' || text === BTN_NOTIFY) {
    await send(m.chat.id, notifyText(link), { reply_markup: notifyKeyboard(link) });
    return;
  }
  if (cmd === '/help' || text === BTN_HELP) {
    await send(m.chat.id, HELP_TEXT, {
      reply_markup: { inline_keyboard: [[{ text: `🔗 Отвязать номер ${formatPhone(link.phone)}`, callback_data: 'unlink' }]] },
    });
    return;
  }
  // Бот ждал адрес доставки — этот текст и есть адрес
  if (text && !text.startsWith('/') && (await onShopText(m.chat.id, text))) return;
  await send(m.chat.id, 'Выберите кнопку в меню внизу 👇', { reply_markup: await menuFor(link) });
}

/**
 * Сообщение людям по номерам телефонов — тем, кто привязал этот номер в боте (поделился контактом).
 * Для уведомлений из разделов: учебный центр пишет родителю о пропуске. Возвращает, скольким дошло.
 */
export async function notifyPhones(phones: string[], text: string): Promise<number> {
  const list = [...new Set(phones.filter(Boolean))];
  if (!list.length) return 0;
  const links = await asSystem(async () =>
    (await query<{ chat_id: string }>('SELECT chat_id FROM telegram_links WHERE phone = ANY($1) AND blocked_at IS NULL', [list])).rows,
  );
  let sent = 0;
  for (const l of links) if (await send(l.chat_id, text)) sent++;
  return sent;
}
