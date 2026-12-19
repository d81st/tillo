import { asSystem, query } from '../../../db/pool.js';
import { config } from '../../../config.js';
import { OWNER_KB, escapeHtml, ownerAlertTargets, send } from '../../../core/telegram/index.js';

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
export async function longSessionTick(now: Date = new Date()): Promise<number> {
  let sent = 0;
  for (const o of await ownerAlertTargets()) {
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
        [o.businessIds, now.toISOString(), o.longHours],
      ),
    );
    for (const s of rows) {
      const kind = s.minutes >= 24 * 60 && o.longHours < 24 ? 'day' : 'long';
      // Отметка — до отправки: сбой Telegram не должен слать одно и то же каждые 5 минут.
      // Сессия, о которой уже сказали «больше суток», второй раз про порог не пишет
      const fresh = await asSystem(() =>
        query(
          `INSERT INTO session_alerts (session_id, account_id, kind)
           SELECT $1, $2, $3 WHERE NOT EXISTS (SELECT 1 FROM session_alerts WHERE session_id = $1 AND account_id = $2 AND kind = 'day')
           ON CONFLICT DO NOTHING`,
          [s.id, o.accountId, kind],
        ),
      );
      if (!fresh.rowCount) continue;
      const since = new Intl.DateTimeFormat('ru-RU', {
        timeZone: config.businessTimezone,
        hour: '2-digit',
        minute: '2-digit',
        day: s.minutes >= 20 * 60 ? '2-digit' : undefined,
        month: s.minutes >= 20 * 60 ? '2-digit' : undefined,
      }).format(s.started_at);
      const text = [
        `⏰ <b>${escapeHtml(s.business)}</b>`,
        `«${escapeHtml(s.station)}»: сессия идёт <b>${hm(s.minutes)}</b> (с ${since})${s.paused ? ', сейчас на паузе' : ''}.`,
        kind === 'day' ? 'Больше суток — скорее всего, её забыли закрыть.' : 'Не забыли ли её закрыть?',
        'Если гость ушёл раньше, администратор при закрытии исправит сумму за время.',
      ].join('\n');
      if (await send(o.chatId, text, { reply_markup: OWNER_KB })) sent++;
    }
  }
  return sent;
}
