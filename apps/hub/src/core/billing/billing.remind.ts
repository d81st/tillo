import { asSystem, query } from '../../db/pool.js';
import { businessLocalNow } from '../lib/clock.js';
import { platformSettings } from '../lib/platform.js';
import { subscriptionOf } from '../lib/subscription.js';
import { escapeHtml } from '../telegram/telegram.api.js';
import { businessQuote } from './billing.service.js';

/**
 * Напоминание о подписке в Telegram владельца (учебник, глава 33): за 3 дня и за день до конца оплаченного или
 * пробного периода, когда он закончился (идут льготные дни) и когда бизнес перешёл в «только просмотр».
 * Каждое — один раз на каждый срок (subscription_reminders): продлили подписку — новый срок, напоминания снова.
 * Шлём днём (с 10 до 21 по времени бизнеса) и только тем, у кого привязан Telegram владельца.
 */

type Stage = 'd3' | 'd1' | 'grace' | 'expired';
type Sender = (chatId: string, text: string, extra?: Record<string, unknown>) => Promise<boolean>;

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const DAY = 86_400_000;
/** Давно закончившиеся подписки не будим: «только просмотр» напоминаем, если срок вышел не раньше этих дней назад */
const EXPIRED_RECENT_DAYS = 14;

/** Дата в часовом поясе бизнеса: «25 декабря» и ключ «2026-12-25» */
function localDay(d: Date): { text: string; iso: string } {
  const iso = businessLocalNow(d).date;
  const [, mm, dd] = iso.split('-').map(Number);
  return { text: `${dd} ${MONTHS[mm - 1]}`, iso };
}

const money = (n: number) => `${Math.round(n).toLocaleString('ru-RU')} сум`;
const days = (n: number) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'день' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'дня' : 'дней'}`;

interface BizRow {
  id: number;
  name: string;
  billing_free: boolean | null;
  trial_until: Date | null;
  paid_until: Date | null;
}

export async function subscriptionRemindTick(send: Sender, now: Date = new Date()): Promise<number> {
  const hour = Math.floor(businessLocalNow(now).minutesOfDay / 60);
  if (hour < 10 || hour >= 21) return 0;
  const settings = await platformSettings();
  const { rows } = await asSystem(() =>
    query<BizRow>(`SELECT id, name, billing_free, trial_until, paid_until FROM businesses WHERE status = 'active' AND NOT COALESCE(billing_free, FALSE)`),
  );
  let sent = 0;
  for (const b of rows) {
    const sub = subscriptionOf(b, settings.graceDays, now.getTime());
    if (!sub.until) continue;
    const stage: Stage | null =
      sub.state === 'paid' || sub.state === 'trial'
        ? sub.daysLeft! <= 1
          ? 'd1'
          : sub.daysLeft! <= 3
            ? 'd3'
            : null
        : sub.state === 'grace'
          ? 'grace'
          : sub.state === 'expired' && now.getTime() - sub.until.getTime() < EXPIRED_RECENT_DAYS * DAY
            ? 'expired'
            : null;
    if (!stage) continue;
    const chats = await ownerChats(b.id);
    if (!chats.length) continue;
    const until = localDay(sub.until);
    // Отметку ставим до отправки: сбой Telegram не должен слать одно и то же каждые 5 минут
    const mark = await asSystem(() =>
      query('INSERT INTO subscription_reminders (business_id, until, stage) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [b.id, until.iso, stage]),
    );
    if (!mark.rowCount) continue;
    const quote = await businessQuote(b.id, now.getTime());
    const text = reminderText(stage, escapeHtml(b.name), sub.state === 'trial', until.text, sub.daysLeft ?? 0, quote.month, settings.payContact);
    for (const chat of chats) if (await send(chat, text)) sent++;
  }
  return sent;
}

function reminderText(stage: Stage, name: string, trial: boolean, until: string, daysLeft: number, month: number, payContact: string): string {
  const period = trial ? 'Пробный период' : 'Оплаченный период';
  const lines =
    stage === 'd3' || stage === 'd1'
      ? [`⏳ <b>Подписка Tillo · «${name}»</b>`, `${period} заканчивается ${until} — ${stage === 'd1' ? 'завтра' : `через ${days(daysLeft)}`}.`]
      : stage === 'grace'
        ? [`⚠️ <b>Подписка Tillo · «${name}»</b>`, `Подписка закончилась ${until}. Ещё ${days(daysLeft)} всё работает как обычно, потом — только просмотр, пока подписку не продлят.`]
        : [`🔒 <b>«${name}» — только просмотр</b>`, `Подписка закончилась ${until}. Данные сохранены и видны, но менять их нельзя, пока подписку не продлят.`];
  if (month > 0) lines.push(`К оплате: ${money(month)} в месяц.`);
  lines.push(payContact ? `Как оплатить: ${escapeHtml(payContact)}` : 'Как оплатить — в приложении: «Аккаунт» → «Подписка».');
  return lines.join('\n');
}

/** Telegram владельцев бизнеса (владелец платит за подписку) */
async function ownerChats(businessId: number): Promise<string[]> {
  const { rows } = await asSystem(() =>
    query<{ chat_id: string }>(
      `SELECT DISTINCT ot.chat_id FROM users u
       JOIN owner_telegram ot ON ot.account_id = COALESCE(u.account_id, u.id)
       WHERE u.business_id = $1 AND u.role = 'owner' AND u.is_active AND ot.chat_id IS NOT NULL AND ot.blocked_at IS NULL`,
      [businessId],
    ),
  );
  return rows.map((r) => r.chat_id);
}
