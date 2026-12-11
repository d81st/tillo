import type { NativeRoutes } from '../../http/native.js';
import { listAuditLog } from './audit.service.js';

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

/** Журнал действий (родные маршруты Fastify) */
export const auditRoutes: NativeRoutes = (r) => {
  r.get('/', { perms: ['audit.view'] }, async (req) => {
    const q = req.query as Record<string, unknown>;
    return listAuditLog({
      limit: Math.min(Math.max(Number(q.limit ?? 50) || 50, 1), 200),
      offset: Math.max(Number(q.offset ?? 0) || 0, 0),
      entity: str(q.entity),
      userId: str(q.userId) ? Number(q.userId) : undefined,
      q: typeof q.q === 'string' && q.q.trim() ? q.q : undefined,
    });
  });
};
