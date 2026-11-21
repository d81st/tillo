import { Router } from 'express';
import { asyncHandler } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { listAuditLog } from './audit.service.js';

export const auditRouter = Router();
auditRouter.use(authRequired, requirePerm('audit.view'));

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

auditRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const q = req.query;
    res.json(
      await listAuditLog({
        limit: Math.min(Math.max(Number(q.limit ?? 50) || 50, 1), 200),
        offset: Math.max(Number(q.offset ?? 0) || 0, 0),
        entity: str(q.entity),
        userId: str(q.userId) ? Number(q.userId) : undefined,
        q: typeof q.q === 'string' && q.q.trim() ? q.q : undefined,
      }),
    );
  }),
);
