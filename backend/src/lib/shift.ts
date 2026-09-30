import { HttpError } from '../middleware/errors.js';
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

/** Денежные операции возможны только при открытой смене — касса должна сходиться */
export async function requireOpenShift(db: Db): Promise<OpenShift> {
  const s = await getOpenShift(db);
  if (!s) throw new HttpError(409, 'Смена не открыта. Сначала откройте смену.', 'NO_SHIFT');
  return s;
}
