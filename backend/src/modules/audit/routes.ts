import { Router } from 'express';
import { query } from '../../db/pool.js';
import { asyncHandler } from '../../middleware/errors.js';
import { likeContains } from '../../lib/like.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';

export const auditRouter = Router();
auditRouter.use(authRequired, requirePerm('audit.view'));

auditRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const limit = Math.min(Number(req.query.limit ?? 50) || 50, 200);
    const offset = Math.max(Number(req.query.offset ?? 0) || 0, 0);
    const params: unknown[] = [];
    const conds: string[] = [];
    if (typeof req.query.entity === 'string' && req.query.entity) {
      params.push(req.query.entity);
      conds.push(`a.entity = $${params.length}`);
    }
    if (typeof req.query.userId === 'string' && req.query.userId) {
      params.push(Number(req.query.userId));
      conds.push(`a.user_id = $${params.length}`);
    }
    if (typeof req.query.q === 'string' && req.query.q.trim()) {
      params.push(likeContains(req.query.q));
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
        [...params, limit, offset],
      ),
      query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM audit_log a ${where}`, params),
    ]);
    res.json({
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
    });
  }),
);
