import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { audit } from '../lib/audit.js';
import { num } from '../lib/db.js';
import { getSettings } from '../lib/settings.js';
import { todayInBusinessTz } from '../lib/clock.js';
import { config } from '../../config.js';
import { markRemindedSchema } from './debts.calls.schema.js';
import type { CallRow } from './debts.types.js';

export async function callList(): Promise<{ businessName: string; rows: CallRow[] }> {
  const s = await getSettings(pool);
  const { rows } = await query(
    `SELECT c.id, c.name, c.phone, c.trust_status,
            SUM(GREATEST(x.remaining, 0))::bigint AS balance,
            MIN(x.due) AS due,
            MAX($3::date - x.due)::int AS overdue_days,
            (SELECT MAX(p.created_at) FROM payments p JOIN debts d2 ON d2.id = p.debt_id
              WHERE d2.customer_id = c.id AND p.voided_at IS NULL) AS last_payment_at,
            (SELECT a.created_at FROM audit_log a
              WHERE a.action = 'debt.reminder' AND a.entity = 'customer' AND a.entity_id = c.id
              ORDER BY a.created_at DESC LIMIT 1) AS last_reminder_at,
            (SELECT a.new_value->>'outcome' FROM audit_log a
              WHERE a.action = 'debt.reminder' AND a.entity = 'customer' AND a.entity_id = c.id
              ORDER BY a.created_at DESC LIMIT 1) AS last_reminder_outcome,
            (SELECT a.new_value->>'promiseDate' FROM audit_log a
              WHERE a.action = 'debt.reminder' AND a.entity = 'customer' AND a.entity_id = c.id
              ORDER BY a.created_at DESC LIMIT 1) AS last_reminder_promise
     FROM (
       SELECT d.id, d.customer_id, COALESCE(d.due_date, (d.created_at AT TIME ZONE $1)::date + $2::int) AS due,
              d.amount - d.written_off - COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.debt_id = d.id AND p.voided_at IS NULL), 0) AS remaining
       FROM debts d WHERE d.voided_at IS NULL
     ) x
     JOIN customers c ON c.id = x.customer_id
     WHERE x.remaining > 0
     GROUP BY c.id
     HAVING MIN(x.due) FILTER (WHERE x.remaining > 0) <= $3::date
     ORDER BY overdue_days DESC, balance DESC
     LIMIT 300`,
    [config.businessTimezone, s.debtTermDays, todayInBusinessTz()],
  );
  return ({
    businessName: s.name,
    rows: rows.map((r) => ({
      customerId: r.id,
      name: r.name,
      phone: r.phone,
      trustStatus: r.trust_status,
      balance: num(r.balance),
      dueDate: r.due instanceof Date ? r.due.toISOString().slice(0, 10) : String(r.due).slice(0, 10),
      overdueDays: Math.max(0, r.overdue_days ?? 0),
      lastPaymentAt: r.last_payment_at,
      lastReminderAt: r.last_reminder_at,
      lastReminderOutcome: r.last_reminder_outcome,
      lastReminderPromiseDate: r.last_reminder_promise,
    })),
  });
}

export async function markReminded(id: number, channel: z.infer<typeof markRemindedSchema>['channel'], outcome: z.infer<typeof markRemindedSchema>['outcome'], promiseDate: z.infer<typeof markRemindedSchema>['promiseDate'], userId: number) {
  const c = await query('SELECT id FROM customers WHERE id = $1', [id]);
  if (!c.rows[0]) throw new HttpError(404, 'Клиент не найден');
  await audit(pool, userId, 'debt.reminder', 'customer', id, null, { channel, outcome: outcome ?? null, promiseDate: promiseDate ?? null });
  return ({ ok: true });
}
