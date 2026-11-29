import { asSystem, pool, query, withBusinessContext } from '../../db/pool.js';
import { config } from '../../config.js';
import { escapeHtml, placesOf, rememberPlace, send, tg, type BotSection, type TelegramLink } from '../../core/telegram/index.js';
import { freeSlots, mastersOnDate } from './salon.slots.js';
import { businessLocalNow } from '../../core/lib/clock.js';
import { HttpError } from '../../middleware/errors.js';
import { bookOnline, cancelOnline } from './salon.online.js';

/**
 * Запись в салон через бота. Бот общий для всех бизнесов, поэтому салоны клиента — это те,
 * куда он пришёл по ссылке записи (t.me/бот?start=s<id>), и те, где он уже есть в базе клиентов.
 * Каждый шаг — кнопки под одним сообщением (сообщение редактируется), состояние — в данных кнопки.
 * Правила (график мастеров, занятость, длительность услуги) — те же, что у кассира, на сервере.
 */

export interface Salon {
  id: number;
  name: string;
  daysAhead: number;
}

const money = (n: number) => `${Math.round(n).toLocaleString('ru-RU')} сум`;
const DOW_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

/** Салоны, где принимают запись через бота и куда этот клиент может записаться */
export async function salonsFor(link: TelegramLink): Promise<Salon[]> {
  const came = await placesOf(link.chat_id, 'salon');
  return asSystem(async () => {
    const { rows } = await query<{ id: number; name: string; salon_days_ahead: number }>(
      `SELECT c.id, COALESCE(NULLIF(bs.name, ''), c.name) AS name, bs.salon_days_ahead
       FROM businesses c JOIN business_settings bs ON bs.business_id = c.id
       WHERE c.status = 'active' AND bs.salon_online_booking
         AND 'salon' = ANY(bs.modules) AND 'telegram' = ANY(bs.modules)
         AND (c.id = ANY($1::int[]) OR EXISTS (SELECT 1 FROM customers cu WHERE cu.business_id = c.id AND cu.phone = $2))
       ORDER BY c.id`,
      [came, link.phone],
    );
    return rows.map((r) => ({ id: r.id, name: r.name, daysAhead: r.salon_days_ahead }));
  });
}

/** Салон по ссылке: принимает ли он запись через бота */
export async function salonById(id: number): Promise<Salon | null> {
  return asSystem(async () => {
    const { rows } = await query<{ id: number; name: string; salon_days_ahead: number }>(
      `SELECT c.id, COALESCE(NULLIF(bs.name, ''), c.name) AS name, bs.salon_days_ahead
       FROM businesses c JOIN business_settings bs ON bs.business_id = c.id
       WHERE c.id = $1 AND c.status = 'active' AND bs.salon_online_booking AND 'salon' = ANY(bs.modules) AND 'telegram' = ANY(bs.modules)`,
      [id],
    );
    return rows[0] ? { id: rows[0].id, name: rows[0].name, daysAhead: rows[0].salon_days_ahead } : null;
  });
}

/* ============================== Экраны ============================== */

type Kb = { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> };
interface Screen {
  text: string;
  kb: Kb;
}

const rows = <T,>(list: T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
};
const ymd = (d: string) => d.replace(/-/g, '');
const fromYmd = (s: string) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
const ruDay = (date: string) => {
  const d = new Date(`${date}T12:00:00Z`);
  const dow = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
  return `${DOW_SHORT[dow - 1]} ${d.getUTCDate()}.${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const fmtWhen = (at: Date) =>
  at.toLocaleString('ru-RU', { timeZone: config.businessTimezone, weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

/** Выбор салона (если их несколько) */
export function salonsScreen(salons: Salon[]): Screen {
  return {
    text: '✂️ <b>Запись</b>\nВыберите салон:',
    kb: { inline_keyboard: salons.map((s) => [{ text: s.name, callback_data: `b:${s.id}` }]) },
  };
}

async function servicesScreen(salon: Salon): Promise<Screen> {
  const list = await withBusinessContext(salon.id, async () =>
    (await query<{ id: number; name: string; price: number; duration_min: number }>(
      'SELECT id, name, price, duration_min FROM services WHERE is_active ORDER BY sort_order, id LIMIT 30',
    )).rows,
  );
  if (!list.length) return { text: `✂️ <b>${escapeHtml(salon.name)}</b>\nУслуги пока не добавлены — запишитесь по телефону салона.`, kb: { inline_keyboard: [] } };
  return {
    text: `✂️ <b>${escapeHtml(salon.name)}</b>\nВыберите услугу:`,
    kb: {
      inline_keyboard: list.map((s) => [{ text: `${s.name} · ${money(s.price)} · ${s.duration_min} мин`, callback_data: `bs:${salon.id}:${s.id}` }]),
    },
  };
}

async function mastersScreen(salon: Salon, serviceId: number): Promise<Screen> {
  const masters = await withBusinessContext(salon.id, () => mastersOnDate(pool, businessLocalNow().date));
  const back = [{ text: '◀️ Назад', callback_data: `b:${salon.id}` }];
  if (!masters.length) return { text: 'Мастеров пока нет — запишитесь по телефону салона.', kb: { inline_keyboard: [back] } };
  return {
    text: `✂️ <b>${escapeHtml(salon.name)}</b>\nК какому мастеру?`,
    kb: {
      inline_keyboard: [
        [{ text: '👥 Любой свободный', callback_data: `bm:${salon.id}:${serviceId}:0` }],
        ...rows(masters.map((m) => ({ text: m.name, callback_data: `bm:${salon.id}:${serviceId}:${m.id}` })), 2),
        back,
      ],
    },
  };
}

async function duration(salonId: number, serviceId: number): Promise<number> {
  const r = await withBusinessContext(salonId, async () =>
    (await query<{ duration_min: number }>('SELECT duration_min FROM services WHERE id = $1 AND is_active', [serviceId])).rows[0],
  );
  if (!r) throw new HttpError(404, 'Услуга больше не доступна — выберите другую.');
  return Math.max(15, r.duration_min);
}

async function daysScreen(salon: Salon, serviceId: number, masterId: number): Promise<Screen> {
  const dur = await duration(salon.id, serviceId);
  const today = businessLocalNow().date;
  const days: string[] = [];
  await withBusinessContext(salon.id, async () => {
    for (let i = 0; i < Math.min(salon.daysAhead, 21) && days.length < 12; i++) {
      const date = addDays(today, i);
      const slots = await freeSlots(pool, { date, durationMin: dur, masterId: masterId || undefined });
      if (slots.length) days.push(date);
    }
  });
  const back = [{ text: '◀️ Назад', callback_data: `bs:${salon.id}:${serviceId}` }];
  if (!days.length) return { text: 'Свободного времени в ближайшие дни нет. Выберите другого мастера или позвоните в салон.', kb: { inline_keyboard: [back] } };
  return {
    text: '📅 Выберите день:',
    kb: {
      inline_keyboard: [
        ...rows(
          days.map((d) => ({ text: d === today ? 'Сегодня' : d === addDays(today, 1) ? 'Завтра' : ruDay(d), callback_data: `bd:${salon.id}:${serviceId}:${masterId}:${ymd(d)}` })),
          3,
        ),
        back,
      ],
    },
  };
}

async function timesScreen(salon: Salon, serviceId: number, masterId: number, date: string): Promise<Screen> {
  const dur = await duration(salon.id, serviceId);
  const slots = await withBusinessContext(salon.id, () => freeSlots(pool, { date, durationMin: dur, masterId: masterId || undefined }));
  const back = [{ text: '◀️ Другой день', callback_data: `bm:${salon.id}:${serviceId}:${masterId}` }];
  if (!slots.length) return { text: 'На этот день свободного времени уже нет.', kb: { inline_keyboard: [back] } };
  // Шаг 15 минут даёт слишком много кнопок — показываем каждые 30 минут, если слотов много
  const shown = slots.length > 24 ? slots.filter((s) => s.time.endsWith(':00') || s.time.endsWith(':30')) : slots;
  return {
    text: `🕒 ${ruDay(date)} — выберите время:`,
    kb: {
      inline_keyboard: [
        ...rows(shown.slice(0, 40).map((s) => ({ text: s.time, callback_data: `bt:${salon.id}:${serviceId}:${masterId}:${ymd(date)}:${s.time.replace(':', '')}` })), 4),
        back,
      ],
    },
  };
}

async function confirmScreen(salon: Salon, serviceId: number, masterId: number, date: string, time: string): Promise<Screen> {
  const info = await withBusinessContext(salon.id, async () => {
    const s = await query<{ name: string; price: number; duration_min: number }>('SELECT name, price, duration_min FROM services WHERE id = $1', [serviceId]);
    const m = masterId
      ? await query<{ name: string }>(`SELECT COALESCE(NULLIF(full_name, ''), username) AS name FROM users WHERE id = $1`, [masterId])
      : null;
    return { s: s.rows[0], m: m?.rows[0]?.name ?? null };
  });
  const cb = `${salon.id}:${serviceId}:${masterId}:${ymd(date)}:${time.replace(':', '')}`;
  return {
    text: [
      '📝 <b>Проверьте запись</b>',
      '',
      `🏢 ${escapeHtml(salon.name)}`,
      `✂️ ${escapeHtml(info.s?.name ?? '')} — ${money(info.s?.price ?? 0)}, ${info.s?.duration_min ?? 0} мин`,
      `👤 ${info.m ? escapeHtml(info.m) : 'Любой свободный мастер'}`,
      `📅 ${ruDay(date)}, ${time}`,
    ].join('\n'),
    kb: {
      inline_keyboard: [
        [{ text: '✅ Записаться', callback_data: `bc:${cb}` }],
        [{ text: '◀️ Другое время', callback_data: `bd:${salon.id}:${serviceId}:${masterId}:${ymd(date)}` }],
      ],
    },
  };
}

/** Записи клиента впереди — во всех салонах */
async function upcoming(link: TelegramLink) {
  return asSystem(async () =>
    (await query<{ id: number; business_id: number; business_name: string; starts_at: Date; master: string | null; services: string | null; confirmed: boolean }>(
      `SELECT v.id, v.business_id, COALESCE(NULLIF(bs.name, ''), cl.name) AS business_name, v.starts_at,
              COALESCE(NULLIF(m.full_name, ''), m.username) AS master,
              (SELECT string_agg(i.name, ', ' ORDER BY i.id) FROM visit_items i WHERE i.visit_id = v.id) AS services,
              v.client_confirmed_at IS NOT NULL AS confirmed
       FROM visits v
       JOIN businesses cl ON cl.id = v.business_id AND cl.status = 'active'
       JOIN business_settings bs ON bs.business_id = v.business_id AND 'telegram' = ANY(bs.modules) AND 'salon' = ANY(bs.modules)
       LEFT JOIN customers c ON c.id = v.customer_id
       LEFT JOIN users m ON m.id = v.master_id
       WHERE v.status = 'booked' AND v.starts_at > now() AND (v.tg_chat_id = $1 OR c.phone = $2)
       ORDER BY v.starts_at LIMIT 10`,
      [link.chat_id, link.phone],
    )).rows,
  );
}

export async function myVisitsScreen(link: TelegramLink): Promise<Screen> {
  const list = await upcoming(link);
  if (!list.length) return { text: '📅 Записей впереди нет.', kb: { inline_keyboard: [[{ text: '✂️ Записаться', callback_data: 'b' }]] } };
  return {
    text: [
      '📅 <b>Ваши записи</b>',
      '',
      ...list.map((v) =>
        [`🗓 <b>${fmtWhen(new Date(v.starts_at))}</b>${v.confirmed ? ' ✅' : ''}`, `🏢 ${escapeHtml(v.business_name)}`, `✂️ ${escapeHtml(v.services ?? '—')}${v.master ? ` · ${escapeHtml(v.master)}` : ''}`].join('\n'),
      ),
    ].join('\n\n'),
    kb: {
      inline_keyboard: list.map((v) => [{ text: `❌ Отменить ${fmtWhen(new Date(v.starts_at))}`, callback_data: `bx:${v.business_id}:${v.id}` }]),
    },
  };
}

/* ============================== Обработка кнопок ============================== */

async function edit(chatId: number, messageId: number | undefined, s: Screen) {
  if (messageId) {
    const r = await tg('editMessageText', { chat_id: chatId, message_id: messageId, text: s.text, parse_mode: 'HTML', reply_markup: s.kb });
    if (r.ok) return;
  }
  await tg('sendMessage', { chat_id: chatId, text: s.text, parse_mode: 'HTML', reply_markup: s.kb });
}

/** Начать запись: в один салон — сразу услуги, в несколько — выбор салона */
export async function startBooking(chatId: number, link: TelegramLink, salonId?: number, messageId?: number): Promise<void> {
  if (salonId) {
    const s = await salonById(salonId);
    if (s) return edit(chatId, messageId, await servicesScreen(s));
  }
  const salons = await salonsFor(link);
  if (!salons.length) {
    await edit(chatId, messageId, {
      text: 'Пока нет салонов, где можно записаться через бота. Попросите в салоне ссылку для записи — она откроет бота сразу на нужном салоне.',
      kb: { inline_keyboard: [] },
    });
    return;
  }
  if (salons.length === 1) return edit(chatId, messageId, await servicesScreen(salons[0]));
  return edit(chatId, messageId, salonsScreen(salons));
}

/**
 * Кнопки записи: b, bs, bm, bd, bt, bc, bx, bxy, rc. Возвращает текст всплывающей подсказки или undefined,
 * если кнопка не про запись.
 */
export async function onBookingCallback(chatId: number, messageId: number | undefined, data: string, link: TelegramLink): Promise<string | null> {
  const [kind, ...p] = data.split(':');
  const n = p.map(Number);
  if (!['b', 'bs', 'bm', 'bd', 'bt', 'bc', 'bx', 'bxy', 'bxn', 'rc', 'my'].includes(kind)) return null;
  if (kind === 'my') {
    await edit(chatId, messageId, await myVisitsScreen(link));
    return '';
  }
  if (kind === 'b' && !p.length) {
    await startBooking(chatId, link, undefined, messageId);
    return '';
  }
  // Подтвердить приход и отменить можно и после того, как салон выключил запись через бота
  if (kind === 'rc' || kind === 'bx' || kind === 'bxy' || kind === 'bxn') return onVisitAction(chatId, messageId, kind, n[0], n[1], link);

  const salon = await salonById(n[0]);
  if (!salon) {
    await edit(chatId, messageId, { text: 'Салон сейчас не принимает запись через бота.', kb: { inline_keyboard: [] } });
    return '';
  }
  try {
    switch (kind) {
      case 'b':
        await edit(chatId, messageId, await servicesScreen(salon));
        break;
      case 'bs':
        await edit(chatId, messageId, await mastersScreen(salon, n[1]));
        break;
      case 'bm':
        await edit(chatId, messageId, await daysScreen(salon, n[1], n[2]));
        break;
      case 'bd':
        await edit(chatId, messageId, await timesScreen(salon, n[1], n[2], fromYmd(p[3])));
        break;
      case 'bt':
        await edit(chatId, messageId, await confirmScreen(salon, n[1], n[2], fromYmd(p[3]), `${p[4].slice(0, 2)}:${p[4].slice(2)}`));
        break;
      case 'bc': {
        const date = fromYmd(p[3]);
        const time = `${p[4].slice(0, 2)}:${p[4].slice(2)}`;
        const v = await withBusinessContext(salon.id, () =>
          bookOnline({ serviceId: n[1], masterId: n[2] || null, date, time, phone: link.phone, name: link.first_name, chatId }),
        );
        await rememberPlace(chatId, 'salon', salon.id);
        const remind = await withBusinessContext(salon.id, async () =>
          (await query<{ m: number }>('SELECT salon_remind_min AS m FROM business_settings WHERE business_id = app_business_id()')).rows[0]?.m ?? 0,
        );
        await edit(chatId, messageId, {
          text: [
            '✅ <b>Вы записаны!</b>',
            '',
            `🏢 ${escapeHtml(salon.name)}`,
            `✂️ ${escapeHtml(v.serviceName)} — ${money(v.price)}`,
            `👤 Мастер: ${escapeHtml(v.masterName)}`,
            `📅 ${fmtWhen(v.startsAt)}`,
            '',
            remind ? `Напомним ${remind === 1440 ? 'за день' : `за ${remind / 60} ч`} до записи.` : '',
            'Не получается прийти — отмените в «📅 Мои записи».',
          ].filter(Boolean).join('\n'),
          kb: { inline_keyboard: [[{ text: '📅 Мои записи', callback_data: 'my' }]] },
        });
        return 'Записали!';
      }
    }
  } catch (err) {
    if (err instanceof HttpError) {
      await edit(chatId, messageId, {
        text: `⚠️ ${escapeHtml(err.message)}`,
        kb: { inline_keyboard: [[{ text: '◀️ Выбрать заново', callback_data: kind === 'bc' ? `bm:${n[0]}:${n[1]}:${n[2]}` : `b:${n[0]}` }]] },
      });
      return '';
    }
    throw err;
  }
  return '';
}

async function onVisitAction(chatId: number, messageId: number | undefined, kind: string, businessId: number, visitId: number, link: TelegramLink): Promise<string> {
  const mine = await withBusinessContext(businessId, async () =>
    (await query<{ starts_at: Date; status: string }>(
      `SELECT v.starts_at, v.status FROM visits v LEFT JOIN customers c ON c.id = v.customer_id
       WHERE v.id = $1 AND (v.tg_chat_id = $2 OR c.phone = $3)`,
      [visitId, chatId, link.phone],
    )).rows[0],
  );
  if (!mine) return 'Запись не найдена';
  if (mine.status !== 'booked') return mine.status === 'cancelled' ? 'Запись уже отменена' : 'Запись уже не активна';
  const when = fmtWhen(new Date(mine.starts_at));
  if (kind === 'rc') {
    await withBusinessContext(businessId, () => query('UPDATE visits SET client_confirmed_at = now(), updated_at = now() WHERE id = $1', [visitId]));
    if (messageId) await tg('editMessageReplyMarkup', { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } });
    await tg('sendMessage', { chat_id: chatId, text: `✅ Спасибо! Ждём вас ${when}.` });
    return 'Ждём вас!';
  }
  if (kind === 'bx') {
    await tg('sendMessage', {
      chat_id: chatId,
      text: `Отменить запись на ${when}?`,
      reply_markup: { inline_keyboard: [[{ text: 'Да, отменить', callback_data: `bxy:${businessId}:${visitId}` }, { text: 'Нет', callback_data: `bxn:${businessId}:${visitId}` }]] },
    });
    return '';
  }
  if (kind === 'bxn') {
    if (messageId) await tg('editMessageText', { chat_id: chatId, message_id: messageId, text: `Хорошо, запись на ${when} остаётся.` });
    return 'Запись остаётся';
  }
  const ok = await withBusinessContext(businessId, () => cancelOnline(visitId, { chatId, phone: link.phone }));
  if (messageId) await tg('editMessageText', { chat_id: chatId, message_id: messageId, text: ok ? `❌ Запись на ${when} отменена.` : 'Отменить не получилось — запись уже началась или закрыта.' });
  return ok ? 'Отменено' : 'Не получилось';
}

/* ============================== Напоминания ============================== */

/**
 * Напоминание о записи: за N минут (настройка салона) — в чат, откуда записались, или клиенту,
 * чей номер привязан к боту. С кнопками «Приду» и «Отменить». Каждая запись — одно напоминание.
 * Запись, сделанная уже внутри окна напоминания, не напоминается (клиент только что записался).
 */
export async function salonRemindTick(send: (chatId: string | number, text: string, extra?: Record<string, unknown>) => Promise<boolean>): Promise<number> {
  const due = await asSystem(async () =>
    (await query<{
      id: number;
      business_id: number;
      business_name: string;
      starts_at: Date;
      created_at: Date;
      remind_min: number;
      chat_id: string | null;
      master: string | null;
      services: string | null;
      address: string;
    }>(
      `SELECT v.id, v.business_id, COALESCE(NULLIF(bs.name, ''), cl.name) AS business_name, v.starts_at, v.created_at,
              bs.salon_remind_min AS remind_min, bs.address,
              COALESCE(v.tg_chat_id, (SELECT l.chat_id FROM telegram_links l WHERE l.phone = c.phone AND l.blocked_at IS NULL ORDER BY l.linked_at DESC LIMIT 1))::text AS chat_id,
              COALESCE(NULLIF(m.full_name, ''), m.username) AS master,
              (SELECT string_agg(i.name, ', ' ORDER BY i.id) FROM visit_items i WHERE i.visit_id = v.id) AS services
       FROM visits v
       JOIN businesses cl ON cl.id = v.business_id AND cl.status = 'active'
       JOIN business_settings bs ON bs.business_id = v.business_id
            AND bs.salon_remind_min > 0 AND 'telegram' = ANY(bs.modules) AND 'salon' = ANY(bs.modules)
       LEFT JOIN customers c ON c.id = v.customer_id
       LEFT JOIN users m ON m.id = v.master_id
       WHERE v.status = 'booked' AND v.reminded_at IS NULL
         AND v.starts_at > now() AND v.starts_at <= now() + make_interval(mins => bs.salon_remind_min)
       ORDER BY v.starts_at LIMIT 200`,
    )).rows,
  );
  let sent = 0;
  for (const v of due) {
    const inWindow = new Date(v.created_at).getTime() > new Date(v.starts_at).getTime() - v.remind_min * 60_000 + 10 * 60_000;
    // Помечаем сразу: повторный запуск не пришлёт второе напоминание
    await withBusinessContext(v.business_id, () => query('UPDATE visits SET reminded_at = now() WHERE id = $1 AND reminded_at IS NULL', [v.id]));
    if (!v.chat_id || inWindow) continue;
    const text = [
      `⏰ <b>Напоминаем о записи</b>`,
      '',
      `📅 <b>${fmtWhen(new Date(v.starts_at))}</b>`,
      `🏢 ${escapeHtml(v.business_name)}${v.address ? `, ${escapeHtml(v.address)}` : ''}`,
      `✂️ ${escapeHtml(v.services ?? '—')}${v.master ? ` · ${escapeHtml(v.master)}` : ''}`,
    ].join('\n');
    const ok = await send(v.chat_id, text, {
      reply_markup: { inline_keyboard: [[{ text: '✅ Приду', callback_data: `rc:${v.business_id}:${v.id}` }, { text: '❌ Отменить', callback_data: `bx:${v.business_id}:${v.id}` }]] },
    });
    if (ok) sent++;
  }
  return sent;
}

/** Салон отменил или перенёс запись — сообщаем клиенту, если он на связи в боте */
export async function notifyVisitChanged(businessId: number, visitId: number, kind: 'cancelled' | 'moved'): Promise<void> {
  // Привязки к боту видны только в системном режиме — запрос с явным салоном
  const v = await asSystem(async () =>
    (await query<{ starts_at: Date; chat_id: string | null; business_name: string; modules: string[] }>(
      `SELECT v.starts_at,
              COALESCE(v.tg_chat_id, (SELECT l.chat_id FROM telegram_links l WHERE l.phone = c.phone AND l.blocked_at IS NULL ORDER BY l.linked_at DESC LIMIT 1))::text AS chat_id,
              bs.name AS business_name, bs.modules
       FROM visits v LEFT JOIN customers c ON c.id = v.customer_id
       JOIN business_settings bs ON bs.business_id = v.business_id
       WHERE v.id = $1 AND v.business_id = $2 AND v.starts_at > now()`,
      [visitId, businessId],
    )).rows[0],
  ).catch(() => null);
  if (!v?.chat_id || !v.modules.includes('telegram')) return;
  const text =
    kind === 'cancelled'
      ? `❌ <b>${escapeHtml(v.business_name)}</b>\nЗапись на ${fmtWhen(new Date(v.starts_at))} отменена салоном. Записаться снова — «✂️ Записаться».`
      : `🔁 <b>${escapeHtml(v.business_name)}</b>\nЗапись перенесена: теперь <b>${fmtWhen(new Date(v.starts_at))}</b>.`;
  await tg('sendMessage', { chat_id: v.chat_id, text, parse_mode: 'HTML' });
}

const BTN_BOOK = '✂️ Записаться';
const BTN_MY = '📅 Мои записи';

/** Раздел бота «Запись в салон»: кнопки, ссылка салона t.me/бот?start=s<номер>, выбор услуги, мастера и времени */
export const salonBot: BotSection = {
  module: 'salon',
  menu: async (link) => ((await salonsFor(link)).length ? [BTN_BOOK, BTN_MY] : null),
  commands: [
    { cmd: '/book', button: BTN_BOOK, run: (chatId, link) => startBooking(chatId, link) },
    {
      cmd: '/visits',
      button: BTN_MY,
      run: async (chatId, link) => {
        const sc = await myVisitsScreen(link);
        await send(chatId, sc.text, { reply_markup: sc.kb });
      },
    },
  ],
  deepLink: {
    prefix: 's',
    find: salonById,
    welcome: (name) => [
      `👋 Здравствуйте! Здесь можно записаться в «${name}» и получить напоминание перед визитом.`,
      '',
      'Нажмите «📱 Поделиться номером» внизу — по номеру салон узнает вас и сможет связаться.',
      'Номер нужен только для этого и никому не передаётся.',
    ],
    hello: (name) => `Запись в «${name}».`,
    unavailable: 'Этот салон сейчас не принимает запись через бота.',
    remember: (chatId, id) => rememberPlace(chatId, 'salon', id),
    start: (chatId, link, id) => startBooking(chatId, link, id),
  },
  // Выбор услуги, мастера, дня, времени; «Приду» и «Отменить» из напоминания
  callback: onBookingCallback,
  help: [`${BTN_BOOK} — запись в салон: услуга, мастер, день и время`, `${BTN_MY} — ваши записи; отменить, если не получается прийти`],
};

/** Рассылка раз в 5 минут: напоминания о записи */
export const salonRemind = () => salonRemindTick(send);
