import { Router } from 'express';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { payDebtSchema, writeOffDebtSchema } from './debts.payments.schema.js';
import { payDebt, voidPayment, writeOffDebt } from './debts.payments.service.js';

export const paymentsRouter = Router();

// Приём оплаты долга: частично или полностью, метод обязателен (иначе кассы не сойдутся)

paymentsRouter.post(
  '/customers/:id(\\d+)/pay',
  requirePerm('debts.manage'),
  asyncHandler(async (req, res) => {
    const customerId = parseId(req.params.id);
    const b = parseBody(
      payDebtSchema,
      req.body,
    );
    res.json(await payDebt(customerId, b, req.user!.id));
  }),
);

// Списать долг (вместо удаления): остаётся в истории и аудите; лимит у сотрудника

paymentsRouter.post(
  '/customers/:id(\\d+)/writeoff',
  requirePerm('debts.manage'),
  asyncHandler(async (req, res) => {
    const customerId = parseId(req.params.id);
    const b = parseBody(
      writeOffDebtSchema,
      req.body,
    );
    const user = req.user!;
    res.json(await writeOffDebt(customerId, b, user));
  }),
);

// Отмена ошибочного погашения (в аудит)

paymentsRouter.post(
  '/payments/:id(\\d+)/void',
  requirePerm('session.void'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 200) : '';
    res.json(await voidPayment(id, reason, req.user!.id));
  }),
);
