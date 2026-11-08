import { num } from '../../core/db.js';

/** Долги с оплатами и остатком — подзапрос по payments агрегируется до JOIN */
export const DEBT_ROWS = `
  SELECT d.*, COALESCE(p.paid, 0) AS paid,
         d.amount - d.written_off - COALESCE(p.paid, 0) AS remaining
  FROM debts d
  LEFT JOIN (SELECT debt_id, SUM(amount) AS paid FROM payments
             WHERE voided_at IS NULL AND debt_id IS NOT NULL GROUP BY debt_id) p ON p.debt_id = d.id
  WHERE d.voided_at IS NULL`;

/** Активные долги клиента в порядке возраста (для погашения/списания по FIFO) */
export async function lockActiveDebts(client: import('pg').PoolClient, customerId: number) {
  const { rows } = await client.query<{ id: number; remaining: string }>(
    `SELECT x.id, x.remaining FROM (${DEBT_ROWS}) x WHERE x.customer_id = $1 AND x.remaining > 0 ORDER BY x.created_at, x.id`,
    [customerId],
  );
  if (rows.length) await client.query('SELECT id FROM debts WHERE id = ANY($1::int[]) FOR UPDATE', [rows.map((r) => r.id)]);
  return rows.map((r) => ({ id: r.id, remaining: num(r.remaining) }));
}
