import type { FastifyRequest } from 'fastify';
import type { NativeRouter } from '../../http/native.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { can } from '../../middleware/auth.js';
import { materialsSchema, serviceSchema } from './salon.services.schema.js';
import { saveMaterials } from './salon.materials.js';
import { listServices, createService, updateService } from './salon.services.service.js';

const p = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);

export function servicesRoutes(r: NativeRouter) {
  const manage = { perms: ['services.manage' as const] };
  r.get('/services', {}, async (req) => listServices(can(req.user, 'services.manage')));
  r.post('/services', manage, async (req, reply) => {
    const d = parseBody(serviceSchema, req.body);
    reply.code(201);
    return createService(d, req.user!.id);
  });
  r.put('/services/:id(^\\d+$)', manage, async (req) => {
    const id = p(req);
    const d = parseBody(serviceSchema, req.body);
    return updateService(id, d, req.user!.id);
  });
  /** Расход материалов на услугу: оплата визита спишет их со склада */
  r.put('/services/:id(^\\d+$)/materials', manage, async (req) => {
    const id = p(req);
    return saveMaterials(id, parseBody(materialsSchema, req.body).items, req.user!.id);
  });
}
