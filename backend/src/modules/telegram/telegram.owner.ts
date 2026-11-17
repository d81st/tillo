import { randomBytes } from 'node:crypto';
import { asSystem, query } from '../../db/pool.js';
import { config } from '../../config.js';
import { businessLocalNow } from '../../core/clock.js';
import { overviewFor } from '../account/index.js';
import { accountMemberships, isManagerRole } from '../../core/account.js';
import { HttpError } from '../../middleware/errors.js';
import { escapeHtml, telegramBotUsername, telegramEnabled } from './telegram.api.js';

/**
 * Telegram владельца (и управляющего): итоги дня по всем его бизнесам — каждый вечер и по кнопке.
 * Привязка — по одноразовой ссылке из приложения (t.me/бот?start=u<код>, действует 15 минут):
 * чужой человек без входа в приложение привязать свой Telegram к чужим деньгам не может.
 */

export const BTN_OWNER_TODAY = '📊 Итоги сегодня';
export const OWNER_KB = { keyboard: [[{ text: BTN_OWNER_TODAY }]], resize_keyboard: true, is_persistent: true };

interface OwnerRow {
  account_id: number;
  chat_id: string | null;
  first_name: string;
  daily: boolean;
  daily_hour: number;
  long_hours: number;
  last_daily_on: string | null;
  linked_at: Date | null;
}

const COLS = 'account_id, chat_id, first_name, daily, daily_hour, long_hours, last_daily_on::text, linked_at';

/** Основная запись аккаунта: у связанных записей других бизнесов — account_id */
export async function accountIdOf(memberId: number): Promise<number> {
  const { rows } = await asSystem(() => query<{ id: number }>('SELECT COALESCE(account_id, id) AS id FROM users WHERE id = $1', [memberId]));
  return rows[0].id;
}

export async function ownerStatus(memberId: number) {
  const accountId = await accountIdOf(memberId);
  const { rows } = await asSystem(() => query<OwnerRow>(`SELECT ${COLS} FROM owner_telegram WHERE account_id = $1`, [accountId]));
  const r = rows[0];
  return {
    linked: !!r?.chat_id,
    firstName: r?.first_name ?? '',
    daily: r?.daily ?? true,
    dailyHour: r?.daily_hour ?? 23,
    longHours: r?.long_hours ?? 6,
    botUsername: telegramBotUsername(),
  };
}

/** Одноразовая ссылка привязки: прошлая ссылка перестаёт работать */
export async function ownerLinkUrl(memberId: number): Promise<{ url: string; expiresAt: Date }> {
  const username = telegramBotUsername();
  if (!username || !telegramEnabled()) throw new HttpError(409, 'Telegram-бот не подключён на сервере', 'TELEGRAM_OFF');
  const accountId = await accountIdOf(memberId);
  const token = randomBytes(16).toString('hex');
  const expiresAt = new Date(Date.now() + 15 * 60_000);
  await asSystem(() =>
    query(
      `INSERT INTO owner_telegram (account_id, link_token, link_token_expires) VALUES ($1, $2, $3)
       ON CONFLICT (account_id) DO UPDATE SET link_token = EXCLUDED.link_token, link_token_expires = EXCLUDED.link_token_expires`,
      [accountId, token, expiresAt],
    ),
  );
  return { url: `https://t.me/${username}?start=u${token}`, expiresAt };
}

export async function updateOwnerSettings(memberId: number, d: { daily: boolean; dailyHour: number; longHours?: number }) {
  const accountId = await accountIdOf(memberId);
  await asSystem(() =>
    query(
      `INSERT INTO owner_telegram (account_id, daily, daily_hour, long_hours) VALUES ($1, $2, $3, COALESCE($4, 6))
       ON CONFLICT (account_id) DO UPDATE SET daily = EXCLUDED.daily, daily_hour = EXCLUDED.daily_hour,
         long_hours = COALESCE($4, owner_telegram.long_hours)`,
      [accountId, d.daily, d.dailyHour, d.longHours ?? null],
    ),
  );
  return ownerStatus(memberId);
}

export async function unlinkOwner(memberId: number) {
  const accountId = await accountIdOf(memberId);
  await asSystem(() => query('UPDATE owner_telegram SET chat_id = NULL, linked_at = NULL, link_token = NULL WHERE account_id = $1', [accountId]));
  return ownerStatus(memberId);
}

/** /start u<код>: привязать этот чат к аккаунту, если код свежий */
export async function claimOwnerLink(token: string, chatId: number, firstName: string): Promise<boolean> {
  return asSystem(async () => {
    const { rows } = await query<{ account_id: number }>(
      'SELECT account_id FROM owner_telegram WHERE link_token = $1 AND link_token_expires > now()',
      [token],
    );
    if (!rows[0]) return false;
    // Один чат — один аккаунт: со старого аккаунта этот чат снимаем
    await query('UPDATE owner_telegram SET chat_id = NULL, linked_at = NULL WHERE chat_id = $1 AND account_id <> $2', [String(chatId), rows[0].account_id]);
    await query(
      `UPDATE owner_telegram SET chat_id = $1, first_name = $2, linked_at = now(), link_token = NULL, link_token_expires = NULL, blocked_at = NULL
       WHERE account_id = $3`,
      [String(chatId), firstName.slice(0, 60), rows[0].account_id],
    );
    return true;
  });
}

export async function ownerByChat(chatId: number | string): Promise<OwnerRow | null> {
  const { rows } = await asSystem(() => query<OwnerRow>(`SELECT ${COLS} FROM owner_telegram WHERE chat_id = $1`, [String(chatId)]));
  return rows[0] ?? null;
}

const money = (n: number) => `${Math.round(n).toLocaleString('ru-RU')} сум`;
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

function pct(cur: number, was: number): string {
  if (was <= 0) return '';
  const p = Math.round(((cur - was) / was) * 100);
  return p === 0 ? ' · как вчера' : ` · ${p > 0 ? '▲' : '▼'} ${Math.abs(p)}% к вчера`;
}

/** Текст итогов дня по всем бизнесам, где человек управляет и видит отчёты */
export async function ownerSummaryText(accountId: number, day: string, title: string): Promise<string | null> {
  const o = await overviewFor(accountId, null, day, day);
  const shown = o.businesses.filter((b) => b.numbers);
  if (!shown.length) return null;
  const [, mm, dd] = day.split('-').map(Number);
  const lines = [`📊 <b>${title} · ${dd} ${MONTHS[mm - 1]}</b>`];
  for (const b of shown) {
    const n = b.numbers!;
    const p = b.previous!;
    lines.push(
      '',
      `🏢 <b>${escapeHtml(b.name)}</b>`,
      `Выручка: <b>${money(n.revenue)}</b>${pct(n.revenue, p.revenue)}`,
      `Прибыль: ${money(n.netProfit)}`,
      `Наличные: ${money(n.cashNet)} · карта: ${money(n.cardNet)}`,
      `Чеков: ${n.checks}${n.checks ? ` · средний ${money(n.avgCheck)}` : ''}`,
    );
    if (n.expenses) lines.push(`Расходы: ${money(n.expenses)}`);
    if (b.shiftOpen !== null) lines.push(b.shiftOpen ? '🟢 Смена открыта' : '⚪️ Смена закрыта');
    if (b.debts) lines.push(`Долги клиентов: ${money(b.debts)}`);
  }
  if (shown.length > 1 && o.total) {
    lines.push('', `Σ <b>Всего по ${shown.length} бизнесам</b>`, `Выручка: <b>${money(o.total.numbers.revenue)}</b>${pct(o.total.numbers.revenue, o.total.previous.revenue)}`, `Прибыль: ${money(o.total.numbers.netProfit)}`);
  }
  return lines.join('\n');
}

/** Вечерняя рассылка: раз в день после выбранного часа (по времени бизнеса) */
export async function ownerDailyTick(send: (chatId: string, text: string, extra?: Record<string, unknown>) => Promise<boolean>, now: Date = new Date()): Promise<number> {
  const local = businessLocalNow(now);
  const hour = Math.floor(local.minutesOfDay / 60);
  const { rows } = await asSystem(() =>
    query<OwnerRow>(
      `SELECT ${COLS} FROM owner_telegram
       WHERE chat_id IS NOT NULL AND daily AND blocked_at IS NULL AND daily_hour <= $1 AND (last_daily_on IS NULL OR last_daily_on < $2::date)`,
      [hour, local.date],
    ),
  );
  let sent = 0;
  for (const r of rows) {
    // Отметку ставим до отправки: сбой Telegram не должен слать итоги каждые 5 минут
    await asSystem(() => query('UPDATE owner_telegram SET last_daily_on = $1 WHERE account_id = $2', [local.date, r.account_id]));
    const text = await ownerSummaryText(r.account_id, local.date, 'Итоги дня');
    if (text && (await send(r.chat_id!, text, { reply_markup: OWNER_KB }))) sent++;
  }
  return sent;
}

/* ---------- Сессия идёт слишком долго ---------- */

const hm = (minutes: number) => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h} ч${m ? ` ${m} мин` : ''}` : `${m} мин`;
};

/**
 * Сессия на точке идёт дольше, чем выбрал владелец (по умолчанию 6 часов), — похоже, её забыли закрыть.
 * Владельцу и управляющему с привязанным Telegram — одно сообщение на порог и ещё одно, если идёт больше суток.
 * Купленное время не тревожит: пакет на 8 часов предупредит только после восьми.
 */
export async function ownerLongSessionTick(send: (chatId: string, text: string, extra?: Record<string, unknown>) => Promise<boolean>, now: Date = new Date()): Promise<number> {
  const owners = await asSystem(() =>
    query<{ account_id: number; chat_id: string; long_hours: number }>(
      'SELECT account_id, chat_id, long_hours FROM owner_telegram WHERE chat_id IS NOT NULL AND blocked_at IS NULL AND long_hours > 0',
    ),
  );
  let sent = 0;
  for (const o of owners.rows) {
    // Бизнесы, где человек управляет и видит отчёты, и где есть точки
    const businesses = (await accountMemberships(o.account_id)).filter((m) => m.isActive && !m.blocked && m.canReports && isManagerRole(m.role));
    if (!businesses.length) continue;
    const { rows } = await asSystem(() =>
      query<{ id: number; business: string; station: string; started_at: Date; minutes: number; paused: boolean }>(
        `SELECT s.id, b.name AS business, COALESCE(st.name, 'точка') AS station, s.started_at, s.paused_at IS NOT NULL AS paused,
                FLOOR(EXTRACT(EPOCH FROM ($2::timestamptz - s.started_at)) / 60)::int AS minutes
         FROM sessions s JOIN businesses b ON b.id = s.business_id LEFT JOIN stations st ON st.id = s.station_id
         WHERE s.status = 'active' AND s.business_id = ANY($1::int[])
           AND s.started_at < $2::timestamptz - make_interval(hours => $3)
           AND (s.planned_minutes IS NULL
                OR s.started_at + make_interval(mins => s.planned_minutes, secs => s.paused_seconds) < $2::timestamptz)
         ORDER BY s.started_at`,
        [businesses.map((b) => b.businessId), now.toISOString(), o.long_hours],
      ),
    );
    for (const s of rows) {
      const kind = s.minutes >= 24 * 60 && o.long_hours < 24 ? 'day' : 'long';
      // Отметка — до отправки: сбой Telegram не должен слать одно и то же каждые 5 минут.
      // Сессия, о которой уже сказали «больше суток», второй раз про порог не пишет
      const fresh = await asSystem(() =>
        query(
          `INSERT INTO session_alerts (session_id, account_id, kind)
           SELECT $1, $2, $3 WHERE NOT EXISTS (SELECT 1 FROM session_alerts WHERE session_id = $1 AND account_id = $2 AND kind = 'day')
           ON CONFLICT DO NOTHING`,
          [s.id, o.account_id, kind],
        ),
      );
      if (!fresh.rowCount) continue;
      const since = new Intl.DateTimeFormat('ru-RU', { timeZone: config.businessTimezone, hour: '2-digit', minute: '2-digit', day: s.minutes >= 20 * 60 ? '2-digit' : undefined, month: s.minutes >= 20 * 60 ? '2-digit' : undefined }).format(s.started_at);
      const text = [
        `⏰ <b>${escapeHtml(s.business)}</b>`,
        `«${escapeHtml(s.station)}»: сессия идёт <b>${hm(s.minutes)}</b> (с ${since})${s.paused ? ', сейчас на паузе' : ''}.`,
        kind === 'day' ? 'Больше суток — скорее всего, её забыли закрыть.' : 'Не забыли ли её закрыть?',
        'Если гость ушёл раньше, администратор при закрытии исправит сумму за время.',
      ].join('\n');
      if (await send(o.chat_id, text, { reply_markup: OWNER_KB })) sent++;
    }
  }
  return sent;
}
