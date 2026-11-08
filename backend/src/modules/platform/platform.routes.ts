import { Router } from 'express';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, superadminOnly } from '../../middleware/auth.js';
import { createClubSchema, renameClubSchema, clubStatusSchema } from './platform.schema.js';
import { listClubs, createClub, renameClub, setClubStatus, resetOwnerPassword, securityOverview } from './platform.service.js';

/**
 * Администратор системы: регистрирует клубы, блокирует их и сбрасывает пароль владельца.
 * Видит только сведения о клубе (название, владелец, статус, число сотрудников) —
 * ни клиентов, ни денег, ни отчётов. Каждое его действие пишется в аудит клуба.
 */
export const platformRouter = Router();

platformRouter.use(authRequired, superadminOnly);

platformRouter.get(
  '/clubs',
  asyncHandler(async (_req, res) => {
    res.json(await listClubs());
  }),
);

platformRouter.post(
  '/clubs',
  asyncHandler(async (req, res) => {
    const b = parseBody(createClubSchema, req.body);
    res.status(201).json(await createClub(b, req.user!.id));
  }),
);

platformRouter.put(
  '/clubs/:id(\\d+)',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(renameClubSchema, req.body);
    res.json(await renameClub(id, b, req.user!.id));
  }),
);

platformRouter.post(
  '/clubs/:id(\\d+)/block',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { reason } = parseBody(clubStatusSchema, req.body ?? {});
    res.json(await setClubStatus(id, 'blocked', reason, req.user!.id));
  }),
);

platformRouter.post(
  '/clubs/:id(\\d+)/unblock',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { reason } = parseBody(clubStatusSchema, req.body ?? {});
    res.json(await setClubStatus(id, 'active', reason, req.user!.id));
  }),
);

platformRouter.post(
  '/clubs/:id(\\d+)/reset-owner-password',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await resetOwnerPassword(id, req.user!.id));
  }),
);

platformRouter.get(
  '/security',
  asyncHandler(async (_req, res) => {
    res.json(await securityOverview());
  }),
);
