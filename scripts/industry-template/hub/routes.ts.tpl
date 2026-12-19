import type { FastifyRequest } from 'fastify';
import { withDefaults, type NativeRoutes } from '../../http/native.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { itemSchema, listQuery, payItemSchema, statusSchema } from './__KEY__.schema.js';
import { create__PASCAL__, list__PASCAL__, pay__PASCAL__, setStatus__PASCAL__, update__PASCAL__ } from './__KEY__.service.js';

const id = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);

/** __LABEL__: записи ведут те, у кого право «__KEY__.manage», деньги принимают с правом «__KEY__.pay». Родные маршруты Fastify. */
export const __KEY__Routes: NativeRoutes = (root) => {
  const r = withDefaults(root, { module: '__KEY__' });
  const MANAGE = { perms: ['__KEY__.manage' as const] };

  r.get('/items', { perms: ['__KEY__.manage', '__KEY__.pay', 'reports.view'] }, async (req) => list__PASCAL__(parseBody(listQuery, req.query)));
  r.post('/items', MANAGE, async (req, reply) => {
    const out = await create__PASCAL__(parseBody(itemSchema, req.body), req.user!);
    reply.code(201);
    return out;
  });
  r.put('/items/:id(^\\d+$)', MANAGE, async (req) => update__PASCAL__(id(req), parseBody(itemSchema, req.body), req.user!));
  r.post('/items/:id(^\\d+$)/status', MANAGE, async (req) => setStatus__PASCAL__(id(req), parseBody(statusSchema, req.body).status, req.user!));
  r.post('/items/:id(^\\d+$)/pay', { perms: ['__KEY__.pay'] }, async (req) => pay__PASCAL__(id(req), parseBody(payItemSchema, req.body), req.user!));
};
