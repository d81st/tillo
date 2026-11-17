import { pool, query } from '../../db/pool.js';
import { escapeHtml, notifyPhones } from '../telegram/index.js';

/** Сообщения родителям из учебного центра — тем, кто привязал свой номер в Telegram-боте */

const ruDate = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;

/** Ученика отметили «не пришёл» — родителю (или самому ученику, если родителя нет) */
export async function notifyAbsent(groupId: number, date: string, absent: Array<{ customerId: number; name: string }>): Promise<number> {
  if (!absent.length) return 0;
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
