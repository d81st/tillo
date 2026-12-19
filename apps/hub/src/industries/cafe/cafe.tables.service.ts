import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { audit } from '../../core/lib/audit.js';
import { tableSchema } from './cafe.tables.schema.js';

/* ============================== Столы ============================== */

export function tableView(r: Record<string, unknown>) {
  return { id: r.id as number, name: r.name as string, zone: r.zone as string, seats: r.seats as number, sortOrder: r.sort_order as number, isActive: r.is_active as boolean };
}

export async function listTables(all: boolean) {
  const { rows } = await query(`SELECT * FROM cafe_tables ${all ? '' : 'WHERE is_active'} ORDER BY sort_order, id`);
  return (rows.map(tableView));
}

export async function createTable(d: z.infer<typeof tableSchema>, userId: number) {
  const { rows } = await query(
    'INSERT INTO cafe_tables (name, zone, seats, sort_order, is_active) VALUES ($1, $2, $3, $4, $5) RETURNING *',
    [d.name, d.zone, d.seats, d.sortOrder, d.isActive],
  );
  await audit(pool, userId, 'cafe.table_create', 'cafe_table', rows[0].id, null, d);
  return (tableView(rows[0]));
}

export async function updateTable(id: number, d: z.infer<typeof tableSchema>) {
  if (!d.isActive) {
    const busy = await query(`SELECT 1 FROM cafe_orders WHERE table_id = $1 AND status = 'open'`, [id]);
    if (busy.rowCount) throw new HttpError(409, 'За столом открыт заказ — сначала закройте его', 'TABLE_BUSY', 'isActive');
  }
  const { rows } = await query(
    'UPDATE cafe_tables SET name = $1, zone = $2, seats = $3, sort_order = $4, is_active = $5 WHERE id = $6 RETURNING *',
    [d.name, d.zone, d.seats, d.sortOrder, d.isActive, id],
  );
  if (!rows[0]) throw new HttpError(404, 'Стол не найден');
  return (tableView(rows[0]));
}
