import type { NativeRouter } from '../../http/native.js';
import { parseId } from '../../middleware/errors.js';
import { customerLedger } from './debts.ledger.service.js';

export function ledgerRoutes(r: NativeRouter) {
  // Кредитная история клиента: журнал движений с остатком после каждого, цифры и подсказка статуса
  r.get('/customers/:id(^\\d+$)', { perms: ['debts.manage', 'reports.view'] }, async (req) => customerLedger(parseId((req.params as Record<string, string>).id)));
}
