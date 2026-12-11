import type { NativeRouter } from '../../http/native.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { approvePaymentsSchema, disputePaymentSchema } from './debts.approvals.schema.js';
import { listApprovals, approvePayments, disputePayment } from './debts.approvals.service.js';

// ---------- Утверждение погашений владельцем («четыре глаза») ----------
// Кассир принял оплату долга — владелец сверяет кассу и карту и утверждает. Утверждённое окончательно.

export function approvalsRoutes(r: NativeRouter) {
  r.get('/approvals', { perms: ['debts.approve', 'reports.view'] }, async (req) =>
    listApprovals((req.query as Record<string, unknown>).status === 'approved' ? 'approved' : 'open'),
  );
  r.post('/approvals/approve', { perms: ['debts.approve'] }, async (req) => approvePayments(parseBody(approvePaymentsSchema, req.body).paymentIds, req.user!.id));
  r.post('/approvals/:id(^\\d+$)/dispute', { perms: ['debts.approve'] }, async (req) => {
    const id = parseId((req.params as Record<string, string>).id);
    return disputePayment(id, parseBody(disputePaymentSchema, req.body).note, req.user!.id);
  });
}
