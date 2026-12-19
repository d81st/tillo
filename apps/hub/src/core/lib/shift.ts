import { HttpError } from '../../middleware/errors.js';
import type { Db } from './db.js';

export interface OpenShift {
  id: number;
  opened_at: Date;
  opened_by: number;
  cash_start: string;
}

export async function getOpenShift(db: Db, lock = false): Promise<OpenShift | null> {
  const { rows } = await db.query<OpenShift>(
    `SELECT id, opened_at, opened_by, cash_start FROM shifts WHERE status = 'open' LIMIT 1 ${lock ? 'FOR UPDATE' : ''}`,
  );
  return rows[0] ?? null;
}

/**
 * Денежные операции возможны только при открытой смене — касса должна сходиться.
 * Если модуль «Смены и касса» выключен, смена не нужна: операции записываются без неё (id = null).
 */
export async function requireOpenShift(db: Db): Promise<{ id: number | null }> {
  const { rows } = await db.query<{ shifts_on: boolean | null; id: number | null }>(
    `SELECT (SELECT 'shifts' = ANY(modules) FROM business_settings WHERE business_id = app_business_id()) AS shifts_on,
            (SELECT id FROM shifts WHERE status = 'open' LIMIT 1) AS id`,
  );
  const r = rows[0];
  if (r?.shifts_on === false) return { id: null };
  if (!r?.id) throw new HttpError(409, 'Смена не открыта. Сначала откройте смену.', 'NO_SHIFT');
  return { id: r.id };
}
