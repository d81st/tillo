import { config } from '../../config.js';
import { getSettings } from '../lib/settings.js';
import { todayInBusinessTz } from '../lib/clock.js';
import { DEBTS_WITH_DUE } from '../lib/credit.js';
import { countByCustomer, registerTrustSource } from './trust.sources.js';

/** Условия ядра: как клиент возвращает долги и сколько покупает в баре. Отрасли добавляют свои в src/modules.ts */
registerTrustSource({
  rules: [
    { key: 'debt_on_time', label: 'Долг возвращён вовремя', unit: 'долг', weight: 15 },
    { key: 'debt_late', label: 'Долг возвращён с опозданием', unit: 'долг', weight: -10 },
    { key: 'debt_overdue_now', label: 'Сейчас просрочен', unit: 'долг', weight: -20, hint: 'Пока долг не возвращён, баллы снижены' },
    { key: 'debt_written_off', label: 'Списанный (невозвращённый) долг', unit: 'долг', weight: -100 },
    { key: 'bar_purchase', label: 'Покупка в баре или магазине', unit: 'покупка', weight: 1, hint: 'Только оплаченное деньгами, не долгом' },
  ],
  async count(db, ids) {
    const s = await getSettings(db);
    const today = todayInBusinessTz();
    const out = new Map<number, Record<string, number>>();
    if (!ids.length) return out;
    const debts = await db.query(
      `SELECT x.customer_id,
              COUNT(*) FILTER (WHERE x.remaining <= 0 AND x.written_off = 0 AND (x.last_paid AT TIME ZONE $1)::date <= x.due)::int AS debt_on_time,
              COUNT(*) FILTER (WHERE x.remaining <= 0 AND x.written_off = 0 AND (x.last_paid AT TIME ZONE $1)::date > x.due)::int AS debt_late,
              COUNT(*) FILTER (WHERE x.remaining > 0 AND $3::date > x.due)::int AS debt_overdue_now,
              COUNT(*) FILTER (WHERE x.written_off > 0)::int AS debt_written_off
       FROM (${DEBTS_WITH_DUE}) x
       WHERE x.customer_id = ANY($4::int[])
       GROUP BY x.customer_id`,
      [config.businessTimezone, s.debtTermDays, today, ids],
    );
    for (const r of debts.rows) {
      out.set(r.customer_id, { debt_on_time: r.debt_on_time, debt_late: r.debt_late, debt_overdue_now: r.debt_overdue_now, debt_written_off: r.debt_written_off });
    }
    const bar = await countByCustomer(
      db,
      `SELECT customer_id, COUNT(*)::int AS bar_purchase
       FROM sales WHERE customer_id = ANY($1::int[]) AND deleted_at IS NULL AND COALESCE(payment_method, '') <> 'debt'
       GROUP BY customer_id`,
      ids,
    );
    for (const [id, v] of bar) out.set(id, { ...(out.get(id) ?? {}), ...v });
    return out;
  },
});
