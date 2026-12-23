import { HttpError } from '../../middleware/errors.js';
import type { Db } from './db.js';

export interface OpenShift {
  id: number;
  opened_at: Date;
  opened_by: number;
  cash_start: string;
}

/**
 * lock: 'close' — сдать смену (ждёт тех, кто сейчас проводит деньги, и никого не пускает), 'money' — провести деньги в эту смену
 * (пока операция не закончена, смену не сдадут). Без замка — только посмотреть. Замок действует внутри транзакции (withTx).
 */
export async function getOpenShift(db: Db, lock?: 'close' | 'money'): Promise<OpenShift | null> {
  const { rows } = await db.query<OpenShift>(
    `SELECT id, opened_at, opened_by, cash_start FROM shifts WHERE status = 'open' LIMIT 1 ${lock === 'close' ? 'FOR UPDATE' : lock === 'money' ? 'FOR SHARE' : ''}`,
  );
  return rows[0] ?? null;
}

/**
 * Денежные операции возможны только при открытой смене — касса должна сходиться.
 * Если модуль «Смены и касса» выключен, смена не нужна: операции записываются без неё (id = null).
 * Смена берётся под замок до конца транзакции: иначе деньги, принятые в секунду сдачи, попадают в уже сверенную смену.
 */
export async function requireOpenShift(db: Db): Promise<{ id: number | null }> {
  const { rows } = await db.query<{ shifts_on: boolean | null }>(
    `SELECT (SELECT 'shifts' = ANY(modules) FROM business_settings WHERE business_id = app_business_id()) AS shifts_on`,
  );
  if (rows[0]?.shifts_on === false) return { id: null };
  const shift = await getOpenShift(db, 'money');
  if (!shift) throw new HttpError(409, 'Смена не открыта. Сначала откройте смену.', 'NO_SHIFT');
  return { id: shift.id };
}

/** Отменить деньги можно, пока их смена не сдана; до конца транзакции её и не сдадут */
export async function assertShiftNotClosed(db: Db, shiftId: number | null, message: string): Promise<void> {
  if (shiftId === null) return;
  const { rows } = await db.query<{ status: string }>('SELECT status FROM shifts WHERE id = $1 FOR SHARE', [shiftId]);
  if (rows[0] && rows[0].status !== 'open') throw new HttpError(400, message);
}
