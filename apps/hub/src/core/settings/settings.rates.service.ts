import { pool, query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { audit } from '../lib/audit.js';
import { businessLocalNow, inWindow, timeToMinutes } from '../lib/clock.js';
import type { PackageInput, RatePlanInput } from './settings.rates.schema.js';
import type { Package, RatePlan } from './settings.types.js';

function planView(r: Record<string, unknown>): RatePlan {
  return {
    id: r.id as number,
    name: r.name as string,
    zone: r.zone as string | null,
    stationId: r.station_id as number | null,
    startsAt: String(r.starts_at).slice(0, 5),
    endsAt: String(r.ends_at).slice(0, 5),
    daysMask: r.days_mask as number,
    hourlyRate: r.hourly_rate as number,
    priority: r.priority as number,
    isActive: r.is_active as boolean,
  };
}

export async function listRatePlans() {
  const { rows } = await query('SELECT * FROM rate_plans ORDER BY is_active DESC, priority DESC, id');
  return (rows.map(planView));
}

export async function createRatePlan(b: RatePlanInput, userId: number) {
  const { rows } = await query<{ id: number }>(
    `INSERT INTO rate_plans (name, zone, station_id, starts_at, ends_at, days_mask, hourly_rate, priority, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [b.name, b.zone, b.stationId, b.startsAt, b.endsAt, b.daysMask, b.hourlyRate, b.priority, b.isActive],
  );
  await audit(pool, userId, 'rate_plan.create', 'rate_plan', rows[0].id, null, b);
  return ({ id: rows[0].id });
}

export async function updateRatePlan(id: number, b: RatePlanInput, userId: number) {
  const old = await query('SELECT * FROM rate_plans WHERE id = $1', [id]);
  if (!old.rows[0]) throw new HttpError(404, 'Тарифный план не найден');
  await query(
    `UPDATE rate_plans SET name = $1, zone = $2, station_id = $3, starts_at = $4, ends_at = $5,
            days_mask = $6, hourly_rate = $7, priority = $8, is_active = $9 WHERE id = $10`,
    [b.name, b.zone, b.stationId, b.startsAt, b.endsAt, b.daysMask, b.hourlyRate, b.priority, b.isActive, id],
  );
  await audit(pool, userId, 'rate_plan.update', 'rate_plan', id, planView(old.rows[0]), b);
  return ({ ok: true });
}

/** Тариф, по которому уже были сессии, выключаем, а не удаляем */
export async function removeRatePlan(id: number, userId: number) {
  const used = await query('SELECT 1 FROM sessions WHERE rate_plan_id = $1 LIMIT 1', [id]);
  if (used.rowCount) await query('UPDATE rate_plans SET is_active = FALSE WHERE id = $1', [id]);
  else await query('DELETE FROM rate_plans WHERE id = $1', [id]);
  await audit(pool, userId, 'rate_plan.delete', 'rate_plan', id);
  return ({ ok: true, deactivated: !!used.rowCount });
}

function packageView(r: Record<string, unknown>): Package {
  const from = r.available_from ? String(r.available_from).slice(0, 5) : null;
  const to = r.available_to ? String(r.available_to).slice(0, 5) : null;
  return {
    id: r.id as number,
    name: r.name as string,
    zone: r.zone as string | null,
    kind: r.kind as Package['kind'],
    minutes: r.minutes as number | null,
    untilTime: r.until_time ? String(r.until_time).slice(0, 5) : null,
    price: r.price as number,
    availableFrom: from,
    availableTo: to,
    isActive: r.is_active as boolean,
    sortOrder: r.sort_order as number,
    availableNow: !from || !to || inWindow(businessLocalNow().minutesOfDay, timeToMinutes(from), timeToMinutes(to)),
  };
}

export async function listPackages(onlyActive: boolean) {
  const { rows } = await query(`SELECT * FROM packages ${onlyActive ? 'WHERE is_active' : ''} ORDER BY sort_order, price, id`);
  return (rows.map(packageView));
}

export async function createPackage(b: PackageInput, userId: number) {
  const { rows } = await query<{ id: number }>(
    `INSERT INTO packages (name, zone, kind, minutes, until_time, price, available_from, available_to, is_active, sort_order)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [b.name, b.zone, b.kind, b.kind === 'duration' ? b.minutes : null, b.kind === 'until' ? b.untilTime : null,
     b.price, b.availableFrom, b.availableTo, b.isActive, b.sortOrder],
  );
  await audit(pool, userId, 'package.create', 'package', rows[0].id, null, b);
  return ({ id: rows[0].id });
}

export async function updatePackage(id: number, b: PackageInput, userId: number) {
  const { rowCount } = await query(
    `UPDATE packages SET name = $1, zone = $2, kind = $3, minutes = $4, until_time = $5, price = $6,
            available_from = $7, available_to = $8, is_active = $9, sort_order = $10 WHERE id = $11`,
    [b.name, b.zone, b.kind, b.kind === 'duration' ? b.minutes : null, b.kind === 'until' ? b.untilTime : null,
     b.price, b.availableFrom, b.availableTo, b.isActive, b.sortOrder, id],
  );
  if (!rowCount) throw new HttpError(404, 'Пакет не найден');
  await audit(pool, userId, 'package.update', 'package', id, null, b);
  return ({ ok: true });
}

/** Пакет, по которому уже были сессии, выключаем, а не удаляем */
export async function removePackage(id: number, userId: number) {
  const used = await query('SELECT 1 FROM sessions WHERE package_id = $1 LIMIT 1', [id]);
  if (used.rowCount) await query('UPDATE packages SET is_active = FALSE WHERE id = $1', [id]);
  else await query('DELETE FROM packages WHERE id = $1', [id]);
  await audit(pool, userId, 'package.delete', 'package', id);
  return ({ ok: true, deactivated: !!used.rowCount });
}
