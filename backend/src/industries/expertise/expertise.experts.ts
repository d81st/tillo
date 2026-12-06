import type { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { audit } from '../../core/lib/audit.js';
import { withTx, type Db } from '../../core/lib/db.js';
import { HttpError } from '../../middleware/errors.js';
import type { AuthUser } from '../../middleware/auth.js';
import type { expertSchema } from './expertise.schema.js';
import type { ExpertiseExpert } from './expertise.types.js';

/**
 * Эксперты — подписанты заключений. Эксперт «только по имени» (без входа в систему) — как в AvtoExpert Pro; сотрудник с ролью
 * «Эксперт» тоже получает запись в списке сам, и тогда он видит свои дела. Имя из списка идёт в документ.
 */

/** Сотрудники с ролью «Эксперт», которых ещё нет в списке, добавляются в него (имя — как в карточке сотрудника) */
async function syncUserExperts(db: Db): Promise<void> {
  await db.query(
    `INSERT INTO expertise_experts (name, user_id)
     SELECT COALESCE(NULLIF(u.full_name, ''), u.username), u.id FROM users u
     WHERE u.role = 'master' AND u.is_active AND NOT EXISTS (SELECT 1 FROM expertise_experts e WHERE e.user_id = u.id)
     ON CONFLICT DO NOTHING`,
  );
}

const SELECT = `SELECT e.id, e.name, e.user_id IS NOT NULL AS user_linked, e.is_active,
                       (SELECT COUNT(*)::int FROM expertise_cases c WHERE c.signer_id = e.id) AS cases
                FROM expertise_experts e LEFT JOIN users u ON u.id = e.user_id`;

interface Row {
  id: number;
  name: string;
  user_linked: boolean;
  is_active: boolean;
  cases: number;
}
const view = (r: Row): ExpertiseExpert => ({ id: r.id, name: r.name, userLinked: r.user_linked, active: r.is_active, cases: r.cases });

/** Эксперты для выбора в деле: действующие; привязанный к отключённому сотруднику не показывается. `all` — и отключённые (для окна управления) */
export async function listExperts(all = false): Promise<ExpertiseExpert[]> {
  await syncUserExperts(pool);
  const { rows } = await query<Row>(`${SELECT} WHERE ${all ? 'TRUE' : '(e.is_active AND (e.user_id IS NULL OR u.is_active))'} ORDER BY e.is_active DESC, lower(e.name)`);
  return rows.map(view);
}

function nameTaken(e: unknown): never | void {
  if ((e as { code?: string }).code === '23505') throw new HttpError(409, 'Эксперт с таким именем уже есть', 'DUPLICATE', 'name');
}

export async function createExpert(d: z.infer<typeof expertSchema>, user: AuthUser): Promise<ExpertiseExpert> {
  try {
    const { rows } = await query<{ id: number }>('INSERT INTO expertise_experts (name, created_by) VALUES ($1, $2) RETURNING id', [d.name, user.id]);
    await audit(pool, user.id, 'expertise.expert_add', 'expertise_expert', rows[0].id, null, { name: d.name });
    return (await query<Row>(`${SELECT} WHERE e.id = $1`, [rows[0].id])).rows.map(view)[0];
  } catch (e) {
    nameTaken(e);
    throw e;
  }
}

/** Переименовать или отключить/включить. Прежние заключения не меняются сами: имя в них — по записи эксперта, поэтому дела с ним помечаются изменёнными */
export async function updateExpert(id: number, d: z.infer<typeof expertSchema>, user: AuthUser): Promise<ExpertiseExpert> {
  await withTx(async (db) => {
    const cur = await db.query<{ name: string; is_active: boolean }>('SELECT name, is_active FROM expertise_experts WHERE id = $1 FOR UPDATE', [id]);
    if (!cur.rows[0]) throw new HttpError(404, 'Эксперт не найден');
    try {
      await db.query('UPDATE expertise_experts SET name = $2, is_active = $3 WHERE id = $1', [id, d.name, d.active]);
    } catch (e) {
      nameTaken(e);
      throw e;
    }
    // Имя эксперта печатается в заключении: дела с ним считаются изменёнными (для «изменено после скачивания»)
    if (cur.rows[0].name !== d.name) await db.query('UPDATE expertise_cases SET updated_at = now() WHERE signer_id = $1', [id]);
    await audit(db, user.id, 'expertise.expert_edit', 'expertise_expert', id, { name: cur.rows[0].name, active: cur.rows[0].is_active }, { name: d.name, active: d.active });
  });
  return (await query<Row>(`${SELECT} WHERE e.id = $1`, [id])).rows.map(view)[0];
}

/** Удалить можно эксперта без дел; с делами — только отключить (имя остаётся в заключениях) */
export async function deleteExpert(id: number, user: AuthUser): Promise<void> {
  await withTx(async (db) => {
    const cur = await db.query<{ name: string; user_id: number | null; cases: number }>(
      'SELECT name, user_id, (SELECT COUNT(*)::int FROM expertise_cases c WHERE c.signer_id = e.id) AS cases FROM expertise_experts e WHERE id = $1 FOR UPDATE',
      [id],
    );
    const e = cur.rows[0];
    if (!e) throw new HttpError(404, 'Эксперт не найден');
    if (e.cases > 0) throw new HttpError(409, `У эксперта ${e.cases} дел — удалить нельзя, отключите его: в старых заключениях имя останется`, 'HAS_CASES');
    if (e.user_id !== null) throw new HttpError(409, 'Это сотрудник с ролью «Эксперт»: отключите его в «Сотрудниках» или снимите роль', 'LINKED_USER');
    await db.query('DELETE FROM expertise_experts WHERE id = $1', [id]);
    await audit(db, user.id, 'expertise.expert_delete', 'expertise_expert', id, { name: e.name }, null);
  });
}

/** Эксперт для дела: действующая запись этого бизнеса. userId — сотрудник, который будет видеть дело (у эксперта «по имени» его нет) */
export async function resolveExpert(db: Db, expertId: number | null): Promise<{ signerId: number | null; userId: number | null }> {
  if (expertId === null) return { signerId: null, userId: null };
  const { rows } = await db.query<{ user_id: number | null; user_active: boolean | null }>(
    `SELECT e.user_id, u.is_active AS user_active FROM expertise_experts e LEFT JOIN users u ON u.id = e.user_id WHERE e.id = $1 AND e.is_active`,
    [expertId],
  );
  const r = rows[0];
  if (!r || (r.user_id !== null && !r.user_active)) throw new HttpError(400, 'Эксперт не найден в списке', 'VALIDATION', 'expertId');
  return { signerId: expertId, userId: r.user_id };
}
