import { Router } from 'express';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { createAnnouncementSchema } from './announcements.schema.js';
import { createAnnouncement, listAnnouncements, removeAnnouncement } from './announcements.service.js';

/**
 * Объявления владельца для сотрудников: «С понедельника PS5 — 20 000/час».
 * Читают все сотрудники клуба; пишет и снимает тот, кто управляет настройками.
 * Текст выводится как обычный текст (React экранирует), разметка не поддерживается.
 */
export const announcementsRouter = Router();
announcementsRouter.use(authRequired);

announcementsRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json({ rows: await listAnnouncements() });
  }),
);

announcementsRouter.post(
  '/',
  requirePerm('settings.manage'),
  asyncHandler(async (req, res) => {
    const input = parseBody(createAnnouncementSchema, req.body);
    const u = req.user!;
    res.status(201).json(await createAnnouncement(input, { id: u.id, name: u.fullName || u.username }));
  }),
);

announcementsRouter.delete(
  '/:id(\\d+)',
  requirePerm('settings.manage'),
  asyncHandler(async (req, res) => {
    await removeAnnouncement(parseId(req.params.id), req.user!.id);
    res.json({ ok: true });
  }),
);
