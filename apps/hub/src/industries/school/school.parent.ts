import { asSystem, pool, query, withBusinessContext } from '../../db/pool.js';
import { num } from '../../core/lib/db.js';
import { todayInBusinessTz } from '../../core/lib/clock.js';
import { escapeHtml } from '../../core/telegram/index.js';
import { accrue, monthBounds } from './school.billing.js';

/**
 * Раздел «📚 Учёба» в Telegram-боте для родителя (или взрослого ученика): по его номеру — дети, группы,
 * расписание, посещаемость за месяц и сколько к оплате. Номер в боте подтверждён контактом, чужого не увидеть.
 */

const DAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const money = (n: number) => `${n.toLocaleString('ru-RU').replace(/\u00a0/g, ' ')} сум`;

/** Центры, где по этому номеру учится ребёнок (или сам человек) */
async function centersOf(phone: string): Promise<Array<{ business_id: number; name: string }>> {
  return asSystem(async () =>
    (await query<{ business_id: number; name: string }>(
      `SELECT DISTINCT e.business_id, COALESCE(NULLIF(bs.name, ''), b.name) AS name
       FROM school_enrollments e
       JOIN customers cu ON cu.id = e.customer_id
       LEFT JOIN school_students s ON s.customer_id = e.customer_id
       JOIN businesses b ON b.id = e.business_id AND b.status = 'active'
       JOIN business_settings bs ON bs.business_id = e.business_id AND 'school' = ANY(bs.modules)
       WHERE e.left_on IS NULL AND (s.parent_phone = $1 OR cu.phone = $1)`,
      [phone],
    )).rows,
  );
}

export async function hasSchoolKids(phone: string): Promise<boolean> {
  return (await centersOf(phone)).length > 0;
}

export async function parentScreen(phone: string): Promise<string> {
  const centers = await centersOf(phone);
  if (!centers.length) return '📚 По этому номеру учеников нет. Если ребёнок учится у нас — попросите администратора указать ваш номер как номер родителя.';
  const today = todayInBusinessTz();
  const { first } = monthBounds(today);
  const blocks: string[] = [];
  for (const c of centers) {
    const rows = await withBusinessContext(c.business_id, async () => {
      // Начисления до сегодняшнего дня — сумма к оплате та же, что видит администратор
      await accrue(pool, today);
      return (await query<{
        name: string; group_name: string; days: number[]; starts_at: string; room: string; teacher: string | null; balance: string; came: number; missed: number;
      }>(
        `SELECT cu.name, g.name AS group_name, g.days, to_char(g.starts_at, 'HH24:MI') AS starts_at, g.room,
                COALESCE(NULLIF(u.full_name, ''), u.username) AS teacher,
                COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.ref_type = 'school_enrollment' AND p.ref_id = e.id AND p.voided_at IS NULL), 0)
                - COALESCE((SELECT SUM(ch.amount) FROM school_charges ch WHERE ch.enrollment_id = e.id), 0) AS balance,
                (SELECT COUNT(*)::int FROM school_attendance a JOIN school_lessons l ON l.id = a.lesson_id
                 WHERE a.enrollment_id = e.id AND l.lesson_date >= $2 AND a.status IN ('present', 'late')) AS came,
                (SELECT COUNT(*)::int FROM school_attendance a JOIN school_lessons l ON l.id = a.lesson_id
                 WHERE a.enrollment_id = e.id AND l.lesson_date >= $2 AND a.status = 'absent') AS missed
         FROM school_enrollments e
         JOIN customers cu ON cu.id = e.customer_id
         JOIN school_groups g ON g.id = e.group_id
         LEFT JOIN users u ON u.id = g.teacher_id
         LEFT JOIN school_students s ON s.customer_id = e.customer_id
         WHERE e.left_on IS NULL AND (s.parent_phone = $1 OR cu.phone = $1)
         ORDER BY cu.name, g.name`,
        [phone, first],
      )).rows;
    });
    const lines = [`📚 <b>${escapeHtml(c.name)}</b>`];
    for (const r of rows) {
      const b = num(r.balance);
      lines.push(
        '',
        `👤 <b>${escapeHtml(r.name)}</b> — «${escapeHtml(r.group_name)}»`,
        `${r.days.map((d) => DAYS[Number(d)]).join(', ')} · ${r.starts_at}${r.room ? ` · каб. ${escapeHtml(r.room)}` : ''}${r.teacher ? ` · ${escapeHtml(r.teacher)}` : ''}`,
        `За ${MONTHS[Number(first.slice(5, 7)) - 1]}: пришёл(а) ${r.came}${r.missed ? `, пропустил(а) ${r.missed}` : ''}`,
        b < 0 ? `К оплате: <b>${money(-b)}</b>` : b > 0 ? `Оплачено вперёд: ${money(b)}` : 'Оплачено ✅',
      );
    }
    blocks.push(lines.join('\n'));
  }
  return [...blocks, '', 'Оплатить можно у администратора центра.'].join('\n\n').replace(/\n\n\n+/g, '\n\n');
}
