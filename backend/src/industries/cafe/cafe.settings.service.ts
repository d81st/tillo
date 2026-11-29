import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import type { Db } from '../../core/lib/db.js';
import { audit } from '../../core/lib/audit.js';
import { updateCafeSettingsSchema } from './cafe.settings.schema.js';
import type { AuthUser } from '../../middleware/auth.js';

/* ============================== Настройки кафе ============================== */

export async function servicePct(db: Db): Promise<number> {
  const { rows } = await db.query<{ p: string }>('SELECT cafe_service_pct AS p FROM business_settings WHERE business_id = app_business_id()');
  return Number(rows[0]?.p ?? 0);
}

/** Обслуживание: процент от суммы, до 100 сум (как скидка) */
export function serviceFor(base: number, pct: number): number {
  if (pct <= 0 || base <= 0) return 0;
  return Math.round((base * pct) / 100 / 100) * 100;
}

export async function getCafeSettings() {
  return ({ servicePct: await servicePct(pool) });
}

export async function updateCafeSettings(b: z.infer<typeof updateCafeSettingsSchema>, user: AuthUser) {
  const pct = Math.round(b.servicePct * 10) / 10;
  const old = await servicePct(pool);
  await query('UPDATE business_settings SET cafe_service_pct = $1, updated_at = now() WHERE business_id = app_business_id()', [pct]);
  await audit(pool, user.id, 'cafe.settings', 'business', user.businessId, { servicePct: old }, { servicePct: pct });
  return ({ servicePct: pct });
}
