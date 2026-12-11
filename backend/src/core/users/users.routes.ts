import type { FastifyRequest } from 'fastify';
import { withDefaults, type NativeRoutes } from '../../http/native.js';
import { HttpError, parseBody, parseId } from '../../middleware/errors.js';
import { passwordSchema, activeSchema, attachAdminSchema, baseSchema, createSchema } from './users.schema.js';
import { listStaff, createStaff, updateStaff, resetStaffPassword, setStaffActive, attachableAdmins, attachAdmin } from './users.service.js';

const p = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);

/** Сотрудники бизнеса — у того, кто ведёт персонал. Родные маршруты Fastify. */
export const usersRoutes: NativeRoutes = (root) => {
  const r = withDefaults(root, { perms: ['staff.manage'] });
  r.get('/', {}, async () => listStaff());
  r.post('/', {}, async (req, reply) => {
    const b = parseBody(createSchema, req.body);
    reply.code(201);
    return createStaff(b, req.user!);
  });
  r.put('/:id(^\\d+$)', {}, async (req) => {
    const id = p(req);
    return updateStaff(id, parseBody(baseSchema, req.body), req.user!);
  });
  r.post('/:id(^\\d+$)/password', {}, async (req) => {
    const id = p(req);
    return resetStaffPassword(id, parseBody(passwordSchema, req.body).newPassword, req.user!);
  });
  r.post('/:id(^\\d+$)/active', {}, async (req) => {
    const id = p(req);
    if (id === req.user!.id) throw new HttpError(400, 'Нельзя отключить самого себя');
    return setStaffActive(id, parseBody(activeSchema, req.body).isActive, req.user!);
  });
  r.get('/attachable-admins', {}, async (req) => attachableAdmins(req.user!));
  r.post('/attach-admin', {}, async (req, reply) => {
    const actor = req.user!;
    if (actor.role !== 'owner') throw new HttpError(403, 'Администратора из другого бизнеса добавляет владелец', 'FORBIDDEN');
    const { accountId } = parseBody(attachAdminSchema, req.body);
    const out = await attachAdmin(actor, accountId);
    reply.code(201);
    return out;
  });
};
