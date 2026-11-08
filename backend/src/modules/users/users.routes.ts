import { Router } from 'express';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { passwordSchema, activeSchema, attachAdminSchema, baseSchema, createSchema } from './users.schema.js';
import { listStaff, createStaff, updateStaff, resetStaffPassword, setStaffActive, attachableAdmins, attachAdmin } from './users.service.js';

export const usersRouter = Router();

usersRouter.use(authRequired, requirePerm('staff.manage'));

usersRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json(await listStaff());
  }),
);

usersRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const b = parseBody(createSchema, req.body);
    const actor = req.user!;
    res.status(201).json(await createStaff(b, actor));
  }),
);

usersRouter.put(
  '/:id(\\d+)',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(baseSchema, req.body);
    const actor = req.user!;
    res.json(await updateStaff(id, b, actor));
  }),
);

usersRouter.post(
  '/:id(\\d+)/password',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(passwordSchema, req.body);
    res.json(await resetStaffPassword(id, b.newPassword, req.user!));
  }),
);

usersRouter.post(
  '/:id(\\d+)/active',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    if (id === req.user!.id) throw new HttpError(400, 'Нельзя отключить самого себя');
    const b = parseBody(activeSchema, req.body);
    res.json(await setStaffActive(id, b.isActive, req.user!));
  }),
);

usersRouter.get(
  '/attachable-admins',
  asyncHandler(async (req, res) => {
    res.json(await attachableAdmins(req.user!));
  }),
);

usersRouter.post(
  '/attach-admin',
  asyncHandler(async (req, res) => {
    const actor = req.user!;
    if (actor.role !== 'owner') throw new HttpError(403, 'Администратора из другого бизнеса добавляет владелец', 'FORBIDDEN');
    const { accountId } = parseBody(attachAdminSchema, req.body);
    res.status(201).json(await attachAdmin(actor, accountId));
  }),
);
