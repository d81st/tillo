import { asSystem, query, withBusinessContext } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { todayInBusinessTz } from '../../core/lib/clock.js';
import { escapeHtml, send, type BotSection, type TelegramLink } from '../../core/telegram/index.js';
import { guestCheckIn } from './hotel.checkin.js';

type Kb = { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> };

interface StayNote {
  id: number;
  business_id: number;
  business_name: string;
  room: string;
  arrives_on: string;
  departs_on: string;
  status: 'booked' | 'in_house';
  chat_id: string | null;
}

const STAY_SQL = `
  SELECT s.id, s.business_id, COALESCE(NULLIF(bs.name, ''), cl.name) AS business_name, r.name AS room,
         s.arrives_on::text, s.departs_on::text, s.status,
         (SELECT l.chat_id FROM telegram_links l WHERE l.phone = $1 AND l.blocked_at IS NULL ORDER BY l.linked_at DESC LIMIT 1)::text AS chat_id
  FROM hotel_stays s
  JOIN hotel_rooms r ON r.id = s.room_id
  JOIN businesses cl ON cl.id = s.business_id AND cl.status = 'active'
  JOIN business_settings bs ON bs.business_id = s.business_id AND 'hotel' = ANY(bs.modules) AND 'telegram' = ANY(bs.modules)
  LEFT JOIN customers c ON c.id = s.customer_id
  WHERE s.status IN ('booked', 'in_house') AND (s.phone = $1 OR c.phone = $1)`;

export async function hasHotelStay(phone: string): Promise<boolean> {
  if (!phone) return false;
  const rows = await asSystem(async () => (await query(`SELECT 1 FROM (${STAY_SQL}) x LIMIT 1`, [phone])).rows);
  return rows.length > 0;
}

export async function myStayScreen(link: TelegramLink): Promise<{ text: string; kb: Kb }> {
  const today = todayInBusinessTz();
  const list = await asSystem(async () => (await query<StayNote>(`${STAY_SQL} ORDER BY s.arrives_on LIMIT 5`, [link.phone])).rows);
  if (!list.length) return { text: '🏨 Активных проживаний по этому номеру нет.', kb: { inline_keyboard: [] } };
  const lines = list.map((s) => {
    const when = s.status === 'in_house' ? 'вы уже в номере' : `заезд ${s.arrives_on.split('-').reverse().join('.')}`;
    return `🏨 <b>${escapeHtml(s.business_name)}</b>\nНомер ${escapeHtml(s.room)} · ${when}\nдо ${s.departs_on.split('-').reverse().join('.')}`;
  });
  const buttons = list
    .filter((s) => s.status === 'booked' && s.arrives_on <= today)
    .map((s) => [{ text: `✅ Я на месте · ${s.room}`, callback_data: `hi:${s.business_id}:${s.id}` }]);
  return { text: lines.join('\n\n'), kb: { inline_keyboard: buttons } };
}

/** Гость подтвердил заезд в боте. Пустая строка — без всплывающего текста. */
export async function confirmHotelArrival(stayId: number, businessId: number, phone: string): Promise<string> {
  const mine = await asSystem(async () =>
    (await query<{ id: number }>(
      `SELECT s.id FROM hotel_stays s LEFT JOIN customers c ON c.id = s.customer_id
       WHERE s.id = $1 AND s.business_id = $2 AND s.status = 'booked' AND (s.phone = $3 OR c.phone = $3)`,
      [stayId, businessId, phone],
    )).rows[0],
  );
  if (!mine) return 'Эта бронь уже закрыта';
  try {
    await withBusinessContext(businessId, () => guestCheckIn(stayId, { guest: true }));
  } catch (err) {
    if (err instanceof HttpError) return err.message;
    throw err;
  }
  return 'Вы заселены. Хорошего отдыха';
}

/** Утром дня заезда — одно сообщение с кнопкой «Я на месте». */
export async function hotelArrivalTick(send: (chatId: string | number, text: string, extra?: Record<string, unknown>) => Promise<boolean>): Promise<number> {
  const today = todayInBusinessTz();
  const due = await asSystem(async () =>
    (await query<StayNote>(
      `SELECT s.id, s.business_id, COALESCE(NULLIF(bs.name, ''), cl.name) AS business_name, r.name AS room,
              s.arrives_on::text, s.departs_on::text, s.status,
              (SELECT l.chat_id FROM telegram_links l
                WHERE l.blocked_at IS NULL AND l.phone = COALESCE(NULLIF(s.phone, ''), c.phone)
                ORDER BY l.linked_at DESC LIMIT 1)::text AS chat_id
       FROM hotel_stays s
       JOIN hotel_rooms r ON r.id = s.room_id
       JOIN businesses cl ON cl.id = s.business_id AND cl.status = 'active'
       JOIN business_settings bs ON bs.business_id = s.business_id AND 'hotel' = ANY(bs.modules) AND 'telegram' = ANY(bs.modules)
       LEFT JOIN customers c ON c.id = s.customer_id
       WHERE s.status = 'booked' AND s.arrives_on = $1::date AND s.reminded_at IS NULL
       ORDER BY s.id LIMIT 100`,
      [today],
    )).rows,
  );
  return sendDue(due, send);
}

async function sendDue(rows: StayNote[], send: (chatId: string | number, text: string, extra?: Record<string, unknown>) => Promise<boolean>): Promise<number> {
  let sent = 0;
  for (const s of rows) {
    await withBusinessContext(s.business_id, () => query('UPDATE hotel_stays SET reminded_at = now() WHERE id = $1 AND reminded_at IS NULL', [s.id]));
    if (!s.chat_id) continue;
    const ok = await send(s.chat_id, `🏨 <b>Сегодня заезд</b>\n${escapeHtml(s.business_name)}, номер ${escapeHtml(s.room)}.\nКогда будете на месте, нажмите кнопку.`, {
      reply_markup: { inline_keyboard: [[{ text: '✅ Я на месте', callback_data: `hi:${s.business_id}:${s.id}` }]] },
    });
    if (ok) sent += 1;
  }
  return sent;
}

const BTN_STAY = '🏨 Моё проживание';

/** Раздел бота «Проживание»: бронь гостя по номеру телефона и «Я на месте» в день заезда */
export const hotelBot: BotSection = {
  module: 'hotel',
  menu: async (link) => ((await hasHotelStay(link.phone)) ? [BTN_STAY] : null),
  commands: [
    {
      cmd: '/stay',
      button: BTN_STAY,
      run: async (chatId, link) => {
        const sc = await myStayScreen(link);
        await send(chatId, sc.text, { reply_markup: sc.kb });
      },
    },
  ],
  callback: async (_chatId, _messageId, data, link) => {
    if (!data.startsWith('hi:')) return null;
    const [, business, stay] = data.split(':');
    return confirmHotelArrival(Number(stay), Number(business), link.phone);
  },
  help: [`${BTN_STAY} — ваша бронь; в день заезда — кнопка «Я на месте»`],
};

/** Рассылка раз в 5 минут: утром дня заезда — «Сегодня заезд» */
export const hotelArrival = () => hotelArrivalTick(send);
