import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { deviceLabel } from '../lib/device-label.js';
import { escapeHtml, telegramBotUsername, telegramEnabled, tg } from '../telegram/telegram.api.js';
import type { SessionMeta } from './auth.session.js';

/**
 * Вход в два шага (учебник, глава 33): у владельца или управляющего, который привязал Telegram и включил «Вход с кодом»,
 * после верного пароля бот присылает 6 цифр, а браузер получает билет. Войти можно только с билетом и кодом —
 * укравший пароль без телефона владельца не войдёт. Кнопка «Это не я» в сообщении отменяет вход.
 * Касса, подключённая кодом из CRM, — уже второй ключ: на ней код не спрашиваем.
 * Все функции — в системном режиме (вызываются из входа, клуб ещё не известен).
 */

const TTL_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/** Нужен ли код этому входу: Telegram привязан, вход с кодом включён, бот работает. Иначе — null */
export async function loginCodeChat(memberId: number): Promise<{ accountId: number; chatId: string } | null> {
  if (!telegramEnabled()) return null;
  const { rows } = await query<{ account_id: number; chat_id: string }>(
    `SELECT ot.account_id, ot.chat_id FROM owner_telegram ot
     WHERE ot.account_id = (SELECT COALESCE(account_id, id) FROM users WHERE id = $1)
       AND ot.login_code AND ot.chat_id IS NOT NULL AND ot.blocked_at IS NULL`,
    [memberId],
  );
  return rows[0] ? { accountId: rows[0].account_id, chatId: rows[0].chat_id } : null;
}

export interface LoginCodeTicket {
  twoStep: true;
  ticket: string;
  expiresAt: Date;
  bot: string | null;
}

/** Пароль верный — выдать билет и прислать код в Telegram. Не дошло — вход не начинается (503) */
export async function startLoginCode(memberId: number, to: { accountId: number; chatId: string }, meta: SessionMeta): Promise<LoginCodeTicket> {
  const ticket = randomBytes(32).toString('hex');
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const buttonId = randomBytes(8).toString('hex');
  const expiresAt = new Date(Date.now() + TTL_MS);
  // Один вход за раз: прошлый код этого аккаунта больше не действует
  await query('DELETE FROM login_codes WHERE account_id = $1 OR expires_at < now()', [to.accountId]);
  await query(
    `INSERT INTO login_codes (ticket_hash, button_id, account_id, member_id, chat_id, code_hash, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [sha(ticket), buttonId, to.accountId, memberId, to.chatId, sha(`${ticket}:${code}`), expiresAt],
  );
  const sent = await tg('sendMessage', {
    chat_id: to.chatId,
    parse_mode: 'HTML',
    text: [
      `🔐 Код входа в Tillo: <code>${code}</code>`,
      '',
      `Устройство: ${escapeHtml(deviceLabel(meta.ua))}${meta.ip ? ` · ${escapeHtml(meta.ip)}` : ''}`,
      'Код действует 5 минут. Никому его не сообщайте — сотрудники Tillo его не спрашивают.',
      '',
      'Если это не вы — нажмите кнопку ниже и смените пароль.',
    ].join('\n'),
    reply_markup: { inline_keyboard: [[{ text: '🚫 Это не я', callback_data: `lc:no:${buttonId}` }]] },
  });
  if (!sent.ok) {
    await query('DELETE FROM login_codes WHERE ticket_hash = $1', [sha(ticket)]);
    throw new HttpError(503, 'Не удалось отправить код в Telegram. Попробуйте ещё раз через минуту.', 'TELEGRAM_SEND');
  }
  return { twoStep: true, ticket, expiresAt, bot: telegramBotUsername() };
}

/** Код из Telegram: верный — запись сотрудника для входа; билет одноразовый */
export async function finishLoginCode(ticket: string, code: string): Promise<number> {
  const { rows } = await query<{ member_id: number; code_hash: string; attempts: number }>(
    'SELECT member_id, code_hash, attempts FROM login_codes WHERE ticket_hash = $1 AND expires_at > now()',
    [sha(ticket)],
  );
  const row = rows[0];
  if (!row) throw new HttpError(401, 'Код устарел или вход отменён — войдите заново', 'CODE_EXPIRED');
  const ok = timingSafeEqual(Buffer.from(sha(`${ticket}:${code.trim()}`)), Buffer.from(row.code_hash));
  if (!ok) {
    const left = MAX_ATTEMPTS - row.attempts - 1;
    if (left <= 0) {
      await query('DELETE FROM login_codes WHERE ticket_hash = $1', [sha(ticket)]);
      throw new HttpError(401, 'Слишком много неверных кодов — войдите заново', 'CODE_EXPIRED');
    }
    await query('UPDATE login_codes SET attempts = attempts + 1 WHERE ticket_hash = $1', [sha(ticket)]);
    throw new HttpError(400, `Неверный код. Осталось попыток: ${left}`, 'CODE_WRONG', 'code');
  }
  await query('DELETE FROM login_codes WHERE ticket_hash = $1', [sha(ticket)]);
  return row.member_id;
}

/** Кнопка «Это не я»: отменить вход, если кнопку нажали в том же чате, куда ушёл код */
export async function rejectLoginCode(buttonId: string, chatId: number | string): Promise<boolean> {
  const r = await query('DELETE FROM login_codes WHERE button_id = $1 AND chat_id = $2', [buttonId, String(chatId)]);
  return (r.rowCount ?? 0) > 0;
}
