import type { FastifyRequest } from 'fastify';
import type { NativeRouter } from '../../http/native.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { payDebtSchema, writeOffDebtSchema } from './debts.payments.schema.js';
import { payDebt, voidPayment, writeOffDebt } from './debts.payments.service.js';

const p = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);

export function paymentsRoutes(r: NativeRouter) {
  // Приём оплаты долга: частично или полностью, метод обязателен (иначе кассы не сойдутся)
  r.post('/customers/:id(^\\d+$)/pay', { perms: ['debts.manage'] }, async (req) => {
    const customerId = p(req);
    return payDebt(customerId, parseBody(payDebtSchema, req.body), req.user!.id);
  });

  // Списать долг (вместо удаления): остаётся в истории и аудите; лимит у сотрудника
  r.post('/customers/:id(^\\d+$)/writeoff', { perms: ['debts.manage'] }, async (req) => {
    const customerId = p(req);
    return writeOffDebt(customerId, parseBody(writeOffDebtSchema, req.body), req.user!);
  });

  // Отмена ошибочного погашения (в аудит)
  r.post('/payments/:id(^\\d+$)/void', { perms: ['session.void'] }, async (req) => {
    const id = p(req);
    const body = req.body as { reason?: unknown } | undefined;
    const reason = typeof body?.reason === 'string' ? body.reason.slice(0, 200) : '';
    return voidPayment(id, reason, req.user!.id);
  });
}
