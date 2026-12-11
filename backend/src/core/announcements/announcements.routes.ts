import type { NativeRoutes } from '../../http/native.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { createAnnouncementSchema } from './announcements.schema.js';
import { createAnnouncement, listAnnouncements, removeAnnouncement } from './announcements.service.js';

/**
 * Объявления владельца для сотрудников: «С понедельника PS5 — 20 000/час».
 * Читают все сотрудники клуба; пишет и снимает тот, кто управляет настройками.
 * Текст выводится как обычный текст (React экранирует), разметка не поддерживается. Родные маршруты Fastify.
 */
export const announcementsRoutes: NativeRoutes = (r) => {
  r.get('/', {}, async () => ({ rows: await listAnnouncements() }));
  r.post('/', { perms: ['settings.manage'] }, async (req, reply) => {
    const input = parseBody(createAnnouncementSchema, req.body);
    const u = req.user!;
    reply.code(201);
    return createAnnouncement(input, { id: u.id, name: u.fullName || u.username });
  });
  r.delete('/:id(^\\d+$)', { perms: ['settings.manage'] }, async (req) => {
    await removeAnnouncement(parseId((req.params as { id: string }).id), req.user!.id);
    return { ok: true };
  });
};
