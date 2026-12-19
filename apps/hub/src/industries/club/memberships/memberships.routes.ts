import type { NativeRoutes } from '../../../http/native.js';
import { parseBody, parseId } from '../../../middleware/errors.js';
import { can } from '../../../middleware/auth.js';
import { cancelSchema, planSchema, sellSchema } from './memberships.schema.js';
import { cancelMembership, customerMemberships, listMemberships, listPlans, savePlan, sellMembership } from './memberships.service.js';

const id = (p: unknown) => parseId((p as { id: string }).id);

/**
 * Абонементы: предоплаченные часы на клиенте. Тарифы абонементов — у того, кто ведёт точки;
 * продаёт кассир (принимает деньги), отменяет с возвратом — тот, кто может отменять операции. Родные маршруты Fastify.
 */
export const membershipsRoutes: NativeRoutes = (r) => {
  const st = { module: 'stations' } as const;
  const desk = { ...st, perms: ['session.close' as const, 'session.start' as const, 'reports.view' as const] };
  r.get('/plans', st, async (req) => listPlans(can(req.user, 'stations.manage')));
  r.post('/plans', { ...st, perms: ['stations.manage'] }, async (req, reply) => {
    reply.code(201);
    return savePlan(null, parseBody(planSchema, req.body), req.user!.id);
  });
  r.put('/plans/:id(^\\d+$)', { ...st, perms: ['stations.manage'] }, async (req) => savePlan(id(req.params), parseBody(planSchema, req.body), req.user!.id));
  r.get('/', desk, async (req) => {
    const q = (req.query as Record<string, unknown>).q;
    return listMemberships(typeof q === 'string' ? q : '');
  });
  r.get('/customers/:id(^\\d+$)', desk, async (req) => customerMemberships(id(req.params)));
  r.post('/sell', { ...st, perms: ['session.close'] }, async (req, reply) => {
    reply.code(201);
    return sellMembership(parseBody(sellSchema, req.body), req.user!);
  });
  r.post('/:id(^\\d+$)/cancel', { ...st, perms: ['session.void'] }, async (req) => cancelMembership(id(req.params), parseBody(cancelSchema, req.body), req.user!));
};
