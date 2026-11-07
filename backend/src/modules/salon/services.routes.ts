import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { can, requirePerm } from '../../middleware/auth.js';
import { audit } from '../../lib/audit.js';

export const servicesRouter = Router();

/* ============================== Услуги ============================== */

function serviceView(r: Record<string, unknown>) {
  return {
    id: r.id as number,
    name: r.name as string,
    category: r.category as string,
    price: r.price as number,
    durationMin: r.duration_min as number,
    commissionPct: r.commission_pct === null ? null : Number(r.commission_pct),
    isActive: r.is_active as boolean,
    sortOrder: r.sort_order as number,
  };
}

servicesRouter.get(
  '/services',
  asyncHandler(async (req, res) => {
    const all = can(req.user, 'services.manage');
    const { rows } = await query(`SELECT * FROM services ${all ? '' : 'WHERE is_active'} ORDER BY sort_order, id`);
    res.json(rows.map(serviceView));
  }),
);

const serviceSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название услуги').max(80, 'Название — до 80 символов'),
  category: z.string().trim().max(40).optional().default(''),
  price: z.number().int().min(0, 'Цена не может быть отрицательной'),
  durationMin: z.number().int().min(5, 'Длительность — от 5 минут').max(600, 'Длительность — до 10 часов'),
  commissionPct: z.number().min(0).max(100, 'Процент — до 100').nullable().optional().default(null),
  isActive: z.boolean().optional().default(true),
  sortOrder: z.number().int().optional().default(0),
});

servicesRouter.post(
  '/services',
  requirePerm('services.manage'),
  asyncHandler(async (req, res) => {
    const d = parseBody(serviceSchema, req.body);
    const { rows } = await query(
      `INSERT INTO services (name, category, price, duration_min, commission_pct, is_active, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [d.name, d.category, d.price, d.durationMin, d.commissionPct, d.isActive, d.sortOrder],
    );
    await audit(pool, req.user!.id, 'service.create', 'service', rows[0].id, null, { name: d.name, price: d.price });
    res.status(201).json(serviceView(rows[0]));
  }),
);

servicesRouter.put(
  '/services/:id(\\d+)',
  requirePerm('services.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const d = parseBody(serviceSchema, req.body);
    const old = await query('SELECT price, commission_pct FROM services WHERE id = $1', [id]);
    if (!old.rows[0]) throw new HttpError(404, 'Услуга не найдена');
    const { rows } = await query(
      `UPDATE services SET name = $1, category = $2, price = $3, duration_min = $4, commission_pct = $5, is_active = $6, sort_order = $7
       WHERE id = $8 RETURNING *`,
      [d.name, d.category, d.price, d.durationMin, d.commissionPct, d.isActive, d.sortOrder, id],
    );
    const o = old.rows[0];
    if (o.price !== d.price || (o.commission_pct === null ? null : Number(o.commission_pct)) !== d.commissionPct) {
      await audit(pool, req.user!.id, 'service.price_change', 'service', id,
        { price: o.price, commissionPct: o.commission_pct === null ? null : Number(o.commission_pct) },
        { price: d.price, commissionPct: d.commissionPct });
    }
    res.json(serviceView(rows[0]));
  }),
);
