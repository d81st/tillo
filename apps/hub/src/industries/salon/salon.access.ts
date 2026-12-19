import { HttpError } from '../../middleware/errors.js';
import { assertPerm, can, type AuthUser } from '../../middleware/auth.js';
import type { Db } from '../../core/lib/db.js';

/** Всё про салон — администратор / кассир; мастер с visits.own — только свои визиты и общую очередь */
export function canAll(user: AuthUser) {
  return can(user, 'visits.manage');
}
/** Смотреть всю запись салона: кто ведёт запись, и владелец/отчёты — только просмотр */
export function canSeeAll(user: AuthUser) {
  return canAll(user) || can(user, 'reports.view');
}
export function assertVisitAccess(user: AuthUser, masterId: number | null, opts: { allowUnassigned?: boolean } = {}) {
  if (canAll(user)) return;
  assertPerm(user, 'visits.own', 'Недостаточно прав для этого действия');
  if (masterId === user.id) return;
  if (opts.allowUnassigned && masterId === null) return;
  throw new HttpError(403, 'Это визит другого мастера', 'FORBIDDEN');
}

export async function assertMaster(db: Db, masterId: number) {
  const { rows } = await db.query(`SELECT 1 FROM users WHERE id = $1 AND is_active AND (is_master OR role = 'master')`, [masterId]);
  if (!rows[0]) throw new HttpError(400, 'Мастер не найден', 'VALIDATION', 'masterId');
}
