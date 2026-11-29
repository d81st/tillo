import { Router } from 'express';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { approvePaymentsSchema, disputePaymentSchema } from './debts.approvals.schema.js';
import { listApprovals, approvePayments, disputePayment } from './debts.approvals.service.js';

export const approvalsRouter = Router();

// ---------- Утверждение погашений владельцем («четыре глаза») ----------
// Кассир принял оплату долга — владелец сверяет кассу и карту и утверждает. Утверждённое окончательно.

approvalsRouter.get(
  '/approvals',
  requirePerm('debts.approve', 'reports.view'),
  asyncHandler(async (req, res) => {
    const status = req.query.status === 'approved' ? 'approved' : 'open';
    res.json(await listApprovals(status));
  }),
);

approvalsRouter.post(
  '/approvals/approve',
  requirePerm('debts.approve'),
  asyncHandler(async (req, res) => {
    const { paymentIds } = parseBody(approvePaymentsSchema, req.body);
    res.json(await approvePayments(paymentIds, req.user!.id));
  }),
);

approvalsRouter.post(
  '/approvals/:id(\\d+)/dispute',
  requirePerm('debts.approve'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { note } = parseBody(disputePaymentSchema, req.body);
    res.json(await disputePayment(id, note, req.user!.id));
  }),
);
