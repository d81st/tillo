import { asSystem, pool, query, withBusinessContext } from '../../db/pool.js';
import { num } from '../../core/lib/db.js';
import { businessLocalNow } from '../../core/lib/clock.js';
import { accrue, monthBounds } from './school.billing.js';
import { escapeHtml, notifyPhones } from '../../core/telegram/index.js';

/** Сообщения родителям из учебного центра — тем, кто привязал свой номер в Telegram-боте */

const ruDate = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;

/** Ученика отметили «не пришёл» — родителю (или самому ученику, если родителя нет) */
export async function notifyAbsent(groupId: number, date: string, absent: Array<{ customerId: number; name: string }>): Promise<number> {
  if (!absent.length) return 0;
  const on = await query<{ notify_absent: boolean }>('SELECT notify_absent FROM school_settings WHERE business_id = app_business_id()');
  if (on.rows[0]?.notify_absent === false) return 0;
  const { rows } = await query<{ customer_id: number; phone: string; business: string; group_name: string; starts_at: string }>(
    `SELECT cu.id AS customer_id, COALESCE(NULLIF(s.parent_phone, ''), cu.phone) AS phone, bs.name AS business, g.name AS group_name,
            to_char(g.starts_at, 'HH24:MI') AS starts_at
     FROM customers cu LEFT JOIN school_students s ON s.customer_id = cu.id
     JOIN school_groups g ON g.id = $1
     JOIN business_settings bs ON bs.business_id = app_business_id()
     WHERE cu.id = ANY($2)`,
    [groupId, absent.map((a) => a.customerId)],
  );
  let sent = 0;
  for (const r of rows) {
    const name = absent.find((a) => a.customerId === r.customer_id)?.name ?? '';
    const text = `📚 <b>${escapeHtml(r.business)}</b>\n${escapeHtml(name)} не пришёл(а) на занятие «${escapeHtml(r.group_name)}» ${ruDate(date)} в ${r.starts_at}.`;
    sent += await notifyPhones([r.phone], text);
  }
  return sent;
}

const MONTHS_GEN = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const money = (n: number) => `${n.toLocaleString('ru-RU').replace(/\u00a0/g, ' ')} сум`;

/**
 * Раз в месяц, в выбранное центром число (с 10:00), родителям должников — напоминание об оплате.
 * Одно сообщение на телефон (все дети и группы вместе), одно напоминание на запись в месяц.
 */
export async function schoolRemindTick(now: Date): Promise<number> {
  const local = businessLocalNow(now);
  if (local.minutesOfDay < 10 * 60) return 0;
  const day = Number(local.date.slice(8, 10));
  const month = monthBounds(local.date).first;
  const centers = await asSystem(async () =>
    (await query<{ business_id: number; name: string }>(
      `SELECT bs.business_id, bs.name FROM business_settings bs
       JOIN businesses b ON b.id = bs.business_id
       LEFT JOIN school_settings ss ON ss.business_id = bs.business_id
       WHERE 'school' = ANY(bs.modules) AND b.status <> 'blocked'
         AND COALESCE(ss.remind_day, 5) > 0 AND COALESCE(ss.remind_day, 5) <= $1`,
      [day],
    )).rows,
  );
  let sent = 0;
  for (const c of centers) {
    sent += await withBusinessContext(c.business_id, async () => {
      await accrue(pool, local.date);
      const { rows } = await query<{ id: number; name: string; group_name: string; phone: string; balance: string }>(
        `SELECT * FROM (
           SELECT e.id, cu.name, g.name AS group_name, COALESCE(NULLIF(s.parent_phone, ''), cu.phone) AS phone,
                  COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.ref_type = 'school_enrollment' AND p.ref_id = e.id AND p.voided_at IS NULL), 0)
                  - COALESCE((SELECT SUM(ch.amount) FROM school_charges ch WHERE ch.enrollment_id = e.id), 0) AS balance
           FROM school_enrollments e JOIN customers cu ON cu.id = e.customer_id JOIN school_groups g ON g.id = e.group_id
           LEFT JOIN school_students s ON s.customer_id = e.customer_id
           WHERE e.left_on IS NULL
             AND NOT EXISTS (SELECT 1 FROM school_reminders r WHERE r.enrollment_id = e.id AND r.month = $1::date)
         ) x WHERE balance < 0 AND phone <> ''`,
        [month],
      );
      const byPhone = new Map<string, typeof rows>();
      for (const r of rows) byPhone.set(r.phone, [...(byPhone.get(r.phone) ?? []), r]);
      let n = 0;
      for (const [phone, list] of byPhone) {
        // Отметка — до отправки: сбой Telegram не должен слать напоминание каждые 5 минут
        for (const r of list) await query('INSERT INTO school_reminders (enrollment_id, month) VALUES ($1, $2) ON CONFLICT DO NOTHING', [r.id, month]);
        const lines = list.map((r) => `• ${escapeHtml(r.name)} — «${escapeHtml(r.group_name)}»: <b>${money(-num(r.balance))}</b>`);
        const total = list.reduce((s, r) => s - num(r.balance), 0);
        const text = [
          `📚 <b>${escapeHtml(c.name)}</b>`,
          `Напоминаем об оплате обучения за ${MONTHS_GEN[Number(month.slice(5, 7)) - 1]}:`,
          ...lines,
          list.length > 1 ? `Всего: <b>${money(total)}</b>` : '',
          'Оплатить можно у администратора центра.',
        ].filter(Boolean).join('\n');
        n += await notifyPhones([phone], text);
      }
      return n;
    });
  }
  return sent;
}
