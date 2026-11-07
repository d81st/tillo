import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { can, requirePerm } from '../../middleware/auth.js';
import { audit } from '../../lib/audit.js';
import { SEE } from './access.js';

export const tablesRouter = Router();

/* ============================== Столы ============================== */

export function tableView(r: Record<string, unknown>) {
  return { id: r.id as number, name: r.name as string, zone: r.zone as string, seats: r.seats as number, sortOrder: r.sort_order as number, isActive: r.is_active as boolean };
}

tablesRouter.get(
  '/tables',
  requirePerm(...SEE, 'tables.manage'),
  asyncHandler(async (req, res) => {
    const all = can(req.user, 'tables.manage') && req.query.all === '1';
    const { rows } = await query(`SELECT * FROM cafe_tables ${all ? '' : 'WHERE is_active'} ORDER BY sort_order, id`);
    res.json(rows.map(tableView));
  }),
);

const tableSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название стола').max(40),
  zone: z.string().trim().max(40).optional().default(''),
  seats: z.number().int().min(1, 'Мест — от 1').max(100).optional().default(4),
  sortOrder: z.number().int().optional().default(0),
  isActive: z.boolean().optional().default(true),
});

tablesRouter.post(
  '/tables',
  requirePerm('tables.manage'),
  asyncHandler(async (req, res) => {
    const d = parseBody(tableSchema, req.body);
    const { rows } = await query(
      'INSERT INTO cafe_tables (name, zone, seats, sort_order, is_active) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [d.name, d.zone, d.seats, d.sortOrder, d.isActive],
    );
    await audit(pool, req.user!.id, 'cafe.table_create', 'cafe_table', rows[0].id, null, d);
    res.status(201).json(tableView(rows[0]));
  }),
);

tablesRouter.put(
  '/tables/:id(\\d+)',
  requirePerm('tables.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const d = parseBody(tableSchema, req.body);
    if (!d.isActive) {
      const busy = await query(`SELECT 1 FROM cafe_orders WHERE table_id = $1 AND status = 'open'`, [id]);
      if (busy.rowCount) throw new HttpError(409, 'За столом открыт заказ — сначала закройте его', 'TABLE_BUSY', 'isActive');
    }
    const { rows } = await query(
      'UPDATE cafe_tables SET name = $1, zone = $2, seats = $3, sort_order = $4, is_active = $5 WHERE id = $6 RETURNING *',
      [d.name, d.zone, d.seats, d.sortOrder, d.isActive, id],
    );
    if (!rows[0]) throw new HttpError(404, 'Стол не найден');
    res.json(tableView(rows[0]));
  }),
);
