import { query } from '../../db/pool.js';
import { likeContains } from '../../core/like.js';
import type { AuditFilter, AuditPage } from './audit.types.js';

/** Журнал действий клуба: новые сверху, с фильтром по разделу, сотруднику и тексту */
export async function listAuditLog(f: AuditFilter): Promise<AuditPage> {
  const params: unknown[] = [];
  const conds: string[] = [];
  if (f.entity) {
    params.push(f.entity);
    conds.push(`a.entity = $${params.length}`);
  }
  if (f.userId) {
    params.push(f.userId);
    conds.push(`a.user_id = $${params.length}`);
  }
  if (f.q) {
    params.push(likeContains(f.q));
    conds.push(`(LOWER(a.action) LIKE $${params.length} ESCAPE '\\' OR LOWER(a.note) LIKE $${params.length} ESCAPE '\\')`);
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const [rows, total] = await Promise.all([
    query(
      `SELECT a.id, a.created_at, a.action, a.entity, a.entity_id, a.old_value, a.new_value, a.note,
              COALESCE(NULLIF(u.full_name, ''), u.username) AS user_name
       FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
       ${where}
       ORDER BY a.created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, f.limit, f.offset],
    ),
    query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM audit_log a ${where}`, params),
  ]);
  return {
    rows: rows.rows.map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      action: r.action,
      entity: r.entity,
      entityId: r.entity_id,
      oldValue: r.old_value,
      newValue: r.new_value,
      note: r.note,
      user: r.user_name,
    })),
    total: total.rows[0].n,
  };
}
