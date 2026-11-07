import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { asyncHandler, parseBody } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import type { Db } from '../../lib/db.js';
import { audit } from '../../lib/audit.js';
import { SEE } from './access.js';

export const settingsRouter = Router();

/* ============================== Настройки кафе ============================== */

export async function servicePct(db: Db): Promise<number> {
  const { rows } = await db.query<{ p: string }>('SELECT cafe_service_pct AS p FROM business_settings WHERE club_id = app_club_id()');
  return Number(rows[0]?.p ?? 0);
}

/** Обслуживание: процент от суммы, до 100 сум (как скидка) */
export function serviceFor(base: number, pct: number): number {
  if (pct <= 0 || base <= 0) return 0;
  return Math.round((base * pct) / 100 / 100) * 100;
}

settingsRouter.get(
  '/settings',
  requirePerm(...SEE, 'tables.manage'),
  asyncHandler(async (_req, res) => {
    res.json({ servicePct: await servicePct(pool) });
  }),
);

settingsRouter.put(
  '/settings',
  requirePerm('settings.manage', 'tables.manage'),
  asyncHandler(async (req, res) => {
    const b = parseBody(z.object({ servicePct: z.number().min(0, 'От 0%').max(30, 'Не больше 30%') }), req.body);
    const pct = Math.round(b.servicePct * 10) / 10;
    const old = await servicePct(pool);
    await query('UPDATE business_settings SET cafe_service_pct = $1, updated_at = now() WHERE club_id = app_club_id()', [pct]);
    await audit(pool, req.user!.id, 'cafe.settings', 'business', req.user!.clubId, { servicePct: old }, { servicePct: pct });
    res.json({ servicePct: pct });
  }),
);
