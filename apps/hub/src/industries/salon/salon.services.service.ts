import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { audit } from '../../core/lib/audit.js';
import { serviceSchema } from './salon.services.schema.js';
import { materialsByService } from './salon.materials.js';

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
    ikpu: (r.ikpu as string) ?? '',
  };
}

export async function listServices(all: boolean) {
  const [{ rows }, materials] = await Promise.all([
    query(`SELECT * FROM services ${all ? '' : 'WHERE is_active'} ORDER BY sort_order, id`),
    all ? materialsByService(pool) : Promise.resolve(new Map<number, never>()),
  ]);
  // Материалы и их себестоимость — тем, кто настраивает услуги (цены закупки мастеру не показываем)
  return rows.map((r) => ({ ...serviceView(r), materials: materials.get(r.id as number) ?? null }));
}

export async function createService(d: z.infer<typeof serviceSchema>, userId: number) {
  const { rows } = await query(
    `INSERT INTO services (name, category, price, duration_min, commission_pct, is_active, sort_order, ikpu)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [d.name, d.category, d.price, d.durationMin, d.commissionPct, d.isActive, d.sortOrder, d.ikpu],
  );
  await audit(pool, userId, 'service.create', 'service', rows[0].id, null, { name: d.name, price: d.price });
  return (serviceView(rows[0]));
}

export async function updateService(id: number, d: z.infer<typeof serviceSchema>, userId: number) {
  const old = await query('SELECT price, commission_pct FROM services WHERE id = $1', [id]);
  if (!old.rows[0]) throw new HttpError(404, 'Услуга не найдена');
  const { rows } = await query(
    `UPDATE services SET name = $1, category = $2, price = $3, duration_min = $4, commission_pct = $5, is_active = $6, sort_order = $7, ikpu = $8
     WHERE id = $9 RETURNING *`,
    [d.name, d.category, d.price, d.durationMin, d.commissionPct, d.isActive, d.sortOrder, d.ikpu, id],
  );
  const o = old.rows[0];
  if (o.price !== d.price || (o.commission_pct === null ? null : Number(o.commission_pct)) !== d.commissionPct) {
    await audit(pool, userId, 'service.price_change', 'service', id,
      { price: o.price, commissionPct: o.commission_pct === null ? null : Number(o.commission_pct) },
      { price: d.price, commissionPct: d.commissionPct });
  }
  return (serviceView(rows[0]));
}
