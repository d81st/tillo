import { config } from '../../config.js';
import { escapeHtml } from './telegram.api.js';
import type { BusinessDebt, LedgerEvent } from './telegram.data.js';
import type { TelegramLink } from './telegram.bot.js';

/** Тексты бота: долги, история и экран уведомлений. Клавиатура и команды живут в bot.ts. */

export const money = (n: number) => `${Math.round(n).toLocaleString('ru-RU')} сум`;
export const isoToRu = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
export const dayMonth = (d: Date) =>
  d.toLocaleDateString('ru-RU', { timeZone: config.businessTimezone, day: '2-digit', month: '2-digit' });
export const formatPhone = (p: string) => (p.length === 13 ? `${p.slice(0, 4)} ${p.slice(4, 6)} ${p.slice(6, 9)} ${p.slice(9, 11)} ${p.slice(11)}` : p);

export const DOW = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
/** Стандартный день недельного напоминания — воскресенье (7), в 10:00 */
export const DEFAULT_WEEKLY_DOW = 7;
export const DOW_FULL = ['понедельник', 'вторник', 'среду', 'четверг', 'пятницу', 'субботу', 'воскресенье'];
export const HOURS = [9, 10, 12, 15, 18, 20];

/** Долги по клубам: остаток, срок, просрочка, сколько брал и вернул */
export function debtsText(debts: BusinessDebt[], phone: string): string {
  if (debts.length === 0) {
    return [
      `По номеру ${formatPhone(phone)} записей в клубах пока нет.`,
      'Если вы брали в долг — попросите кассира указать этот номер в вашей карточке клиента, и долг появится здесь.',
    ].join('\n');
  }
  const blocks = debts.map((d) => {
    const lines = [`🏢 <b>${escapeHtml(d.businessName)}</b>`];
    if (d.balance > 0) {
      lines.push(`💰 Долг: <b>${money(d.balance)}</b>`);
      if (d.overdueDays > 0) lines.push(`⚠️ Просрочка ${d.overdueDays} дн. — срок был ${d.nextDueDate ? isoToRu(d.nextDueDate) : '—'}`);
      else if (d.nextDueDate) lines.push(`📅 Вернуть до ${isoToRu(d.nextDueDate)}`);
    } else {
      lines.push('✅ Долгов нет');
    }
    if (d.totalBorrowed > 0) lines.push(`Брали всего ${money(d.totalBorrowed)} · вернули ${money(d.paid)}`);
    return lines.join('\n');
  });
  const owing = debts.filter((d) => d.balance > 0);
  if (owing.length > 1) blocks.push(`Итого долг: <b>${money(owing.reduce((a, d) => a + d.balance, 0))}</b>`);
  return blocks.join('\n\n');
}

const EVENT_ICON: Record<LedgerEvent['kind'], string> = { charge: '🔴', payment: '🟢', writeoff: '⚪️', correction: '✏️' };

function eventLine(e: LedgerEvent, withBusiness: boolean): string {
  const sign = e.amount > 0 ? '+' : '−';
  return `${EVENT_ICON[e.kind]} ${dayMonth(e.at)} · ${escapeHtml(e.title)}${withBusiness ? ` (${escapeHtml(e.businessName)})` : ''}\n      <b>${sign}${money(Math.abs(e.amount))}</b> → остаток ${money(e.balance)}`;
}

export function historyText(events: LedgerEvent[]): string {
  if (events.length === 0) return 'Записей пока нет.';
  const manyBusinesses = new Set(events.map((e) => e.businessName)).size > 1;
  return [`📜 <b>Последние записи</b> (новые сверху)`, '', ...events.map((e) => eventLine(e, manyBusinesses))].join('\n');
}

/** Одна новая запись — текст мгновенного уведомления */
export function changeText(e: LedgerEvent): string {
  const what =
    e.kind === 'charge'
      ? `Записан долг <b>${money(e.amount)}</b> — ${escapeHtml(e.title)}`
      : e.kind === 'payment'
        ? `Принята оплата <b>${money(-e.amount)}</b> (${e.title === 'Оплата картой' ? 'картой' : 'наличными'}). Спасибо!`
        : e.kind === 'writeoff'
          ? `Клуб списал долг <b>${money(-e.amount)}</b>`
          : `Исправлена запись: <b>${e.amount > 0 ? '+' : '−'}${money(Math.abs(e.amount))}</b>`;
  return `🔔 <b>${escapeHtml(e.businessName)}</b>\n${what}\nОстаток долга: <b>${money(e.balance)}</b>`;
}

export function notifyText(l: TelegramLink): string {
  const on = (v: boolean) => (v ? 'включено' : 'выключено');
  return [
    '🔔 <b>Уведомления</b>',
    'Нажмите на пункт, чтобы включить или выключить его. Напоминания о долге приходят, только если долг есть.',
    '',
    `• Каждую неделю, в ${DOW_FULL[l.weekly_dow - 1]} — ${on(l.notify_weekly)}`,
    `• В последний день месяца — ${on(l.notify_monthly)}`,
    `• За день до срока возврата — ${on(l.notify_due)}`,
    `• Сразу при новом долге или оплате — ${on(l.notify_changes)}`,
    `• Время напоминаний: ${l.notify_hour}:00`,
  ].join('\n');
}
