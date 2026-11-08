import { Router } from 'express';
import { asyncHandler, parseId } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { customerLedger } from './debts.ledger.service.js';

export const ledgerRouter = Router();

// Кредитная история клиента: журнал движений с остатком после каждого, цифры и подсказка статуса

ledgerRouter.get(
  '/customers/:id(\\d+)',
  requirePerm('debts.manage', 'reports.view'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await customerLedger(id));
  }),
);
