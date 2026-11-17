import { businessLocalNow } from '../../core/clock.js';
import { escapeHtml, telegramEnabled } from './telegram.api.js';
import { allActiveLinks, send, updateLink, type TelegramLink } from './telegram.bot.js';
import { changeText, debtsText } from './telegram.copy.js';
import { debtsByPhone, lastLedgerId, ledgerByPhone, type BusinessDebt } from './telegram.data.js';
import { salonRemindTick } from './telegram.booking.js';
import { hotelArrivalTick } from './telegram.hotel.js';
import { ownerDailyTick, ownerLongSessionTick } from './telegram.owner.js';

/**
 * Рассылка напоминаний клиентам. Запускается раз в несколько минут (и при каждом пробуждении сервера);
 * повторный запуск ничего не дублирует — у каждой ссылки помечено, что и когда уже отправлено.
 */

function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

let running = false;

/**
 * Рассылки других разделов (учебный центр — напоминание об оплате) регистрируются здесь сами:
 * так рассылка не тянет к себе чужие модули, а раздел пользуется общим расписанием раз в 5 минут.
 */
const extraTicks: Array<{ name: string; run: (now: Date) => Promise<number> }> = [];

export function registerTelegramTick(name: string, run: (now: Date) => Promise<number>): void {
  if (!extraTicks.some((t) => t.name === name)) extraTicks.push({ name, run });
}

export async function telegramTick(now: Date = new Date(), log = console.error): Promise<{ sent: number }> {
  if (!telegramEnabled() || running) return { sent: 0 };
  running = true;
  let sent = 0;
  try {
    const local = businessLocalNow(now);
    const today = local.date;
    const hour = Math.floor(local.minutesOfDay / 60);
    const tomorrow = addDaysIso(today, 1);
    const lastDayOfMonth = tomorrow.slice(5, 7) !== today.slice(5, 7);
    const dow = local.dow + 1; // 1 — понедельник

    // Салоны: напоминания о записи
    try {
      sent += await salonRemindTick(send);
    } catch (err) {
      log('[telegram] напоминания о записи не отправлены:', err instanceof Error ? err.message : err);
    }
    try {
      sent += await hotelArrivalTick(send);
    } catch (err) {
      log('[telegram] напоминания о заезде не отправлены:', err instanceof Error ? err.message : err);
    }
    try {
      sent += await ownerDailyTick(send, now);
    } catch (err) {
      log('[telegram] итоги дня владельцам не отправлены:', err instanceof Error ? err.message : err);
    }
    try {
      sent += await ownerLongSessionTick(send, now);
    } catch (err) {
      log('[telegram] уведомления о долгих сессиях не отправлены:', err instanceof Error ? err.message : err);
    }
    for (const t of extraTicks) {
      try {
        sent += await t.run(now);
      } catch (err) {
        log(`[telegram] ${t.name}: не отправлено:`, err instanceof Error ? err.message : err);
      }
    }
    for (const l of await allActiveLinks()) {
      try {
        sent += await processLink(l, { today, hour, tomorrow, lastDayOfMonth, dow });
      } catch (err) {
        log('[telegram] напоминание не отправлено:', err instanceof Error ? err.message : err);
      }
    }
  } finally {
    running = false;
  }
  return { sent };
}

async function processLink(
  l: TelegramLink,
  t: { today: string; hour: number; tomorrow: string; lastDayOfMonth: boolean; dow: number },
): Promise<number> {
  let sent = 0;
  const lastId = Number(l.last_ledger_id);

  // Сразу: новый долг, оплата, списание
  if (l.notify_changes) {
    const fresh = (await ledgerByPhone(l.phone, { limit: 10, afterId: lastId })).reverse();
    if (fresh.length) {
      for (const e of fresh) if (await send(l.chat_id, changeText(e))) sent++;
      await updateLink(l.chat_id, { last_ledger_id: fresh[fresh.length - 1].id });
    }
  } else {
    // Выключено — двигаем отметку, чтобы при включении не прислать всё накопленное
    const id = await lastLedgerId(l.phone);
    if (id > lastId) await updateLink(l.chat_id, { last_ledger_id: id });
  }

  if (t.hour < l.notify_hour) return sent;
  const wantWeekly = l.notify_weekly && t.dow === l.weekly_dow && l.last_weekly_on !== t.today;
  const wantMonthly = l.notify_monthly && t.lastDayOfMonth && l.last_monthly_on !== t.today;
  const wantDue = l.notify_due && l.last_due_on !== t.today;
  if (!wantWeekly && !wantMonthly && !wantDue) return sent;

  const debts: BusinessDebt[] = await debtsByPhone(l.phone);
  const owing = debts.filter((d) => d.balance > 0);
  const marks: Record<string, string> = {};

  if (wantMonthly) {
    marks.last_monthly_on = t.today;
    if (owing.length && (await send(l.chat_id, `📆 <b>Итоги месяца</b>\n\n${debtsText(owing, l.phone)}`))) sent++;
  }
  // В последний день месяца, совпавший с днём недельного напоминания, второе такое же сообщение не шлём
  if (wantWeekly) {
    marks.last_weekly_on = t.today;
    if (owing.length && !wantMonthly && (await send(l.chat_id, `🗓 <b>Напоминание о долге</b>\n\n${debtsText(owing, l.phone)}`))) sent++;
  }
  if (wantDue) {
    marks.last_due_on = t.today;
    const dueTomorrow = owing.filter((d) => d.nextDueDate === t.tomorrow);
    if (dueTomorrow.length) {
      const text = [
        '⏰ <b>Завтра срок возврата долга</b>',
        '',
        ...dueTomorrow.map((d) => `🏢 ${escapeHtml(d.businessName)}: <b>${Math.round(d.balance).toLocaleString('ru-RU')} сум</b>`),
      ].join('\n');
      if (await send(l.chat_id, text)) sent++;
    }
  }
  await updateLink(l.chat_id, marks);
  return sent;
}

let timer: NodeJS.Timeout | null = null;

/** Запуск рассылки по таймеру (раз в 5 минут) и сразу после старта сервера */
export function startTelegramScheduler(): void {
  if (timer || !telegramEnabled()) return;
  // Ошибка рассылки (например, база временно недоступна) не должна ронять сервер — повторим на следующем круге
  const tick = () => telegramTick().catch((err) => console.error('[telegram] рассылка не выполнена:', err instanceof Error ? err.message : err));
  setTimeout(tick, 15_000).unref();
  timer = setInterval(tick, 5 * 60_000);
  timer.unref();
}
