import { Router } from 'express';
import { authRequired } from '../../middleware/auth.js';
import { requireModule } from '../../core/modules.js';
import { approvalsRouter } from './debts.approvals.routes.js';
import { callsRouter } from './debts.calls.routes.js';
import { debtorsRouter } from './debts.debtors.routes.js';
import { ledgerRouter } from './debts.ledger.routes.js';
import { paymentsRouter } from './debts.payments.routes.js';
import { postingRouter } from './debts.posting.routes.js';

/** Долги: списки, карточка, звонки, проводки, оплаты и утверждение. Пути /api/debts те же. */
export const debtsRouter = Router();
debtsRouter.use(authRequired, requireModule('debts'));
debtsRouter.use(debtorsRouter);
debtsRouter.use(ledgerRouter);
debtsRouter.use(callsRouter);
debtsRouter.use(postingRouter);
debtsRouter.use(paymentsRouter);
debtsRouter.use(approvalsRouter);
