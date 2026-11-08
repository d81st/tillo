import type { Db } from './db.js';

/** Запись в аудит-лог: кто, что, когда, старое/новое значение */
export async function audit(
  db: Db,
  userId: number | null,
  action: string,
  entity: string,
  entityId: number | null,
  oldValue: unknown = null,
  newValue: unknown = null,
  note = '',
): Promise<void> {
  await db.query(
    `INSERT INTO audit_log (user_id, action, entity, entity_id, old_value, new_value, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      userId,
      action,
      entity,
      entityId,
      oldValue === null ? null : JSON.stringify(oldValue),
      newValue === null ? null : JSON.stringify(newValue),
      note,
    ],
  );
}
