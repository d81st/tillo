import type { FastifyRequest } from 'fastify';
import { withDefaults, type NativeRouter } from '../../http/native.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { planSchema, packageSchema } from './settings.rates.schema.js';
import { listRatePlans, createRatePlan, updateRatePlan, removeRatePlan, listPackages, createPackage, updatePackage, removePackage } from './settings.rates.service.js';

const p = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);

/** Тарифы и пакеты точек — часть настроек клуба, модуль «Точки» */
export function ratesRoutes(root: NativeRouter) {
  const r = withDefaults(root, { module: 'stations' });
  const manage = { perms: ['stations.manage' as const] };
  r.get('/rate-plans', {}, async () => listRatePlans());
  r.post('/rate-plans', manage, async (req, reply) => {
    const b = parseBody(planSchema, req.body);
    const out = await createRatePlan(b, req.user!.id);
    reply.code(201);
    return out;
  });
  r.put('/rate-plans/:id(^\\d+$)', manage, async (req) => {
    const id = p(req);
    return updateRatePlan(id, parseBody(planSchema, req.body), req.user!.id);
  });
  r.delete('/rate-plans/:id(^\\d+$)', manage, async (req) => removeRatePlan(p(req), req.user!.id));
  r.get('/packages', {}, async (req) => listPackages((req.query as Record<string, unknown>).active === '1'));
  r.post('/packages', manage, async (req, reply) => {
    const b = parseBody(packageSchema, req.body);
    const out = await createPackage(b, req.user!.id);
    reply.code(201);
    return out;
  });
  r.put('/packages/:id(^\\d+$)', manage, async (req) => {
    const id = p(req);
    return updatePackage(id, parseBody(packageSchema, req.body), req.user!.id);
  });
  r.delete('/packages/:id(^\\d+$)', manage, async (req) => removePackage(p(req), req.user!.id));
}
