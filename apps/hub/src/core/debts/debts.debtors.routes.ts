import type { NativeRouter } from '../../http/native.js';
import { listDebtors } from './debts.debtors.service.js';

export function debtorsRoutes(r: NativeRouter) {
  // Должники: по клиентам, с KPI
  r.get('/debtors', { perms: ['debts.manage', 'reports.view'] }, async (req) => {
    const q = req.query as Record<string, unknown>;
    const status = q.status === 'closed' ? 'closed' : 'active';
    const search = typeof q.q === 'string' ? q.q.trim().toLowerCase() : '';
    const sort = typeof q.sort === 'string' ? q.sort : 'amount';
    return listDebtors(status, search, sort);
  });
}
