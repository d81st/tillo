import type { FastifyRequest } from 'fastify';
import type { NativeRoutes } from '../../http/native.js';
import type { AuthUser } from '../../middleware/auth.js';
import { HttpError, parseBody, parseId } from '../../middleware/errors.js';
import { createGroupSchema, groupMemberSchema, groupSharesSchema, renameGroupSchema } from './groups.schema.js';
import { addToGroup, createGroup, dissolveGroup, listGroups, removeFromGroup, renameGroup, setShares } from './groups.service.js';

function ownerOnly(user: AuthUser) {
  if (user.role !== 'owner') throw new HttpError(403, 'Группы бизнесов настраивает владелец', 'FORBIDDEN');
}

const param = (req: FastifyRequest, name: string) => parseId((req.params as Record<string, string>)[name]);

/** Группы бизнесов: собирает и разбирает только владелец (своих бизнесов). Родные маршруты Fastify */
export const groupsRoutes: NativeRoutes = (r) => {
  const own = { guard: ownerOnly };
  r.get('/', own, async (req) => listGroups(req.user!));
  r.post('/', own, async (req, reply) => {
    reply.code(201);
    return createGroup(req.user!, parseBody(createGroupSchema, req.body));
  });
  r.put('/:id(^\\d+$)', own, async (req) => renameGroup(req.user!, param(req, 'id'), parseBody(renameGroupSchema, req.body).name));
  r.delete('/:id(^\\d+$)', own, async (req) => dissolveGroup(req.user!, param(req, 'id')));
  r.post('/:id(^\\d+$)/businesses', own, async (req) => addToGroup(req.user!, param(req, 'id'), parseBody(groupMemberSchema, req.body).businessId));
  r.delete('/:id(^\\d+$)/businesses/:businessId(^\\d+$)', own, async (req) => removeFromGroup(req.user!, param(req, 'id'), param(req, 'businessId')));
  r.put('/:id(^\\d+$)/shares', own, async (req) => setShares(req.user!, param(req, 'id'), parseBody(groupSharesSchema, req.body).shares));
};
