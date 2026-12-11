import type { FastifyRequest } from 'fastify';
import type { NativeRouter } from '../../http/native.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { can } from '../../middleware/auth.js';
import { cancelPassSchema, passPlanSchema, sellPassSchema } from './salon.passes.schema.js';
import { cancelPass, customerPasses, listPassPlans, savePassPlan, sellPass } from './salon.passes.service.js';

const p = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);

/** Абонементы салона: пакет визитов. Тариф задаёт тот, кто ведёт услуги; продаёт тот, кто принимает оплату. */
export function passesRoutes(r: NativeRouter) {
  const manage = { perms: ['services.manage' as const] };
  r.get('/passes/plans', {}, async (req) => listPassPlans(can(req.user, 'services.manage')));
  r.post('/passes/plans', manage, async (req, reply) => {
    const plan = parseBody(passPlanSchema, req.body);
    reply.code(201);
    return savePassPlan(null, plan);
  });
  r.put('/passes/plans/:id(^\\d+$)', manage, async (req) => savePassPlan(p(req), parseBody(passPlanSchema, req.body)));
  r.get('/passes', { perms: ['visits.pay', 'visits.manage', 'reports.view'] }, async (req) => {
    const customerId = Number((req.query as Record<string, unknown>).customerId);
    if (!Number.isInteger(customerId) || customerId <= 0) return [];
    return customerPasses(customerId);
  });
  r.post('/passes/sell', { perms: ['visits.pay'] }, async (req, reply) => {
    const d = parseBody(sellPassSchema, req.body);
    reply.code(201);
    return sellPass(d, req.user!);
  });
  r.post('/passes/:id(^\\d+$)/cancel', { perms: ['visits.manage'] }, async (req) => cancelPass(p(req), parseBody(cancelPassSchema, req.body), req.user!));
}
