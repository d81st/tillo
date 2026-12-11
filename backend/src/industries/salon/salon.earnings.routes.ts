import type { NativeRouter } from '../../http/native.js';
import { assertPerm, can } from '../../middleware/auth.js';
import { canAll } from './salon.access.js';
import { masterEarnings } from './salon.earnings.service.js';

export function earningsRoutes(r: NativeRouter) {
  // Сколько мастер заработал: процент от оплаченных услуг за период. Мастер видит только себя
  r.get('/earnings', {}, async (req) => {
    const user = req.user!;
    const all = can(user, 'reports.view') || canAll(user);
    if (!all) assertPerm(user, 'visits.own', 'Недостаточно прав для этого действия');
    const q = req.query as Record<string, unknown>;
    return masterEarnings(user, all, typeof q.from === 'string' ? q.from : null, typeof q.to === 'string' ? q.to : null);
  });
}
