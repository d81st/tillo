import { withDefaults, type NativeRoutes } from '../../http/native.js';
import { approvalsRoutes } from './debts.approvals.routes.js';
import { callsRoutes } from './debts.calls.routes.js';
import { debtorsRoutes } from './debts.debtors.routes.js';
import { ledgerRoutes } from './debts.ledger.routes.js';
import { paymentsRoutes } from './debts.payments.routes.js';
import { postingRoutes } from './debts.posting.routes.js';

/** Долги: списки, карточка, звонки, проводки, оплаты и утверждение. Пути /api/debts те же. Родные маршруты Fastify. */
export const debtsRoutes: NativeRoutes = (root) => {
  const r = withDefaults(root, { module: 'debts' });
  debtorsRoutes(r);
  ledgerRoutes(r);
  callsRoutes(r);
  postingRoutes(r);
  paymentsRoutes(r);
  approvalsRoutes(r);
};
