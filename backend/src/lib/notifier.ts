import { config } from '../config.js';
import { pool } from '../db/pool.js';
import { getSettings } from './settings.js';
import { clubLocalNow, timeToMinutes } from './clock.js';
import { liveNumbers, SESSION_COLS, type SessionRowDb } from '../modules/sessions/service.js';

/**
 * Уведомления в Telegram: «время вышло на столе 3», «смена не сдана», «товар закончился».
 * Работают при закрытом приложении. Нужны TELEGRAM_BOT_TOKEN (env) и chat id в настройках бизнеса.
 */
export async function sendTelegram(text: string): Promise<boolean> {
  if (!config.telegramBotToken) return false;
  const { telegramChatId } = await getSettings(pool);
  if (!telegramChatId) return false;
  try {
    const resp = await fetch(`https://api.telegram.org/bot${config.telegramBotToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: telegramChatId, text, parse_mode: 'HTML' }),
    });
    return resp.ok;
  } catch (err) {
    console.error('Telegram send failed:', err instanceof Error ? err.message : err);
    return false;
  }
}

function esc(s: string): string {
  return s.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c] as string);
}

export async function notifyLowStock(productIds: number[]): Promise<void> {
  const { rows } = await pool.query<{ name: string; stock_qty: number }>(
    'SELECT name, stock_qty FROM products WHERE id = ANY($1::int[])',
    [productIds],
  );
  if (!rows.length) return;
  const lines = rows.map((r) => (r.stock_qty <= 0 ? `• ${esc(r.name)} — закончился` : `• ${esc(r.name)} — осталось ${r.stock_qty}`));
  await sendTelegram(`📦 <b>Товар на исходе</b>\n${lines.join('\n')}`);
}

/** Сессии с лимитом, у которых время вышло, — один раз на сессию */
async function checkTimeUp(): Promise<void> {
  const { rows } = await pool.query<SessionRowDb & { station_name: string }>(
    `SELECT ${SESSION_COLS}, st.name AS station_name
     FROM sessions se JOIN stations st ON st.id = se.station_id
     WHERE se.status = 'active' AND se.planned_minutes IS NOT NULL AND se.time_up_notified_at IS NULL`,
  );
  const now = new Date();
  for (const s of rows) {
    if (!liveNumbers(s, now).timeUp) continue;
    const upd = await pool.query(
      'UPDATE sessions SET time_up_notified_at = now() WHERE id = $1 AND time_up_notified_at IS NULL',
      [s.id],
    );
    if (upd.rowCount) await sendTelegram(`⏰ <b>Время вышло</b>: ${esc(s.station_name)} (сессия #${s.id})`);
  }
}

/** Смена не сдана через 30 минут после закрытия клуба — один раз в день */
async function checkUnclosedShift(): Promise<void> {
  const settings = await getSettings(pool);
  const local = clubLocalNow();
  const close = timeToMinutes(settings.closeTime);
  const diff = (local.minutesOfDay - close + 1440) % 1440;
  if (diff < 30 || diff > 180) return;
  const upd = await pool.query(
    `UPDATE shifts SET unclosed_notified_on = $1::date
     WHERE status = 'open' AND (unclosed_notified_on IS NULL OR unclosed_notified_on <> $1::date)
     RETURNING id`,
    [local.date],
  );
  if (upd.rowCount) await sendTelegram('⚠️ <b>Клуб закрылся, а смена не сдана</b>');
}

let timer: NodeJS.Timeout | null = null;

export function startNotifier(): void {
  if (timer) return;
  const tick = () => {
    Promise.all([checkTimeUp(), checkUnclosedShift()]).catch((err) =>
      console.error('Notifier error:', err instanceof Error ? err.message : err),
    );
  };
  timer = setInterval(tick, 60_000);
  timer.unref();
}

export function stopNotifier(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
