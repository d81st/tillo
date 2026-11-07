import { Router } from 'express';
import { authRequired } from '../../middleware/auth.js';
import { requireModule } from '../../lib/modules.js';
import { approvalsRouter } from './approvals.routes.js';
import { callsRouter } from './calls.routes.js';
import { debtorsRouter } from './debtors.routes.js';
import { ledgerRouter } from './ledger.routes.js';
import { paymentsRouter } from './payments.routes.js';
import { postingRouter } from './posting.routes.js';

/** Долги: списки, карточка, звонки, проводки, оплаты и утверждение. Пути /api/debts те же. */
export const debtsRouter = Router();
debtsRouter.use(authRequired, requireModule('debts'));
debtsRouter.use(debtorsRouter);
debtsRouter.use(ledgerRouter);
debtsRouter.use(callsRouter);
debtsRouter.use(postingRouter);
debtsRouter.use(paymentsRouter);
debtsRouter.use(approvalsRouter);
