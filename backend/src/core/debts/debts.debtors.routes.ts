import { Router } from 'express';
import { asyncHandler } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { listDebtors } from './debts.debtors.service.js';

export const debtorsRouter = Router();

// Должники: по клиентам, с KPI

debtorsRouter.get(
  '/debtors',
  requirePerm('debts.manage', 'reports.view'),
  asyncHandler(async (req, res) => {
    const status = req.query.status === 'closed' ? 'closed' : 'active';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const sort = typeof req.query.sort === 'string' ? req.query.sort : 'amount';
    res.json(await listDebtors(status, q, sort));
  }),
);
