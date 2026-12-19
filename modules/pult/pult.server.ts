import { fn } from '@hub/kit';
import { announcementIdSchema, createAnnouncementSchema } from './pult.schema.js';
import { createAnnouncement, listAnnouncements, removeAnnouncement } from './pult.service.js';

/**
 * Серверные функции пульта (учебник, глава 10). Своё у пульта — объявления: читают все сотрудники клуба, пишет и
 * снимает тот, кто управляет настройками. Текст выводится как обычный текст, разметка не поддерживается.
 */
const announcements = fn.meta({ live: ['announcements'] });
const manage = announcements.meta({ perms: ['settings.manage'] });

export const pultFns = {
  announcements: {
    /** Действующие объявления, новые сверху */
    list: announcements.route({ method: 'GET' }).handler(async () => ({ rows: await listAnnouncements() })),
    /** Новое объявление; days — сколько дней висит (без него — пока не снимут) */
    create: manage
      .input(createAnnouncementSchema)
      .handler(({ input, context: { user } }) => createAnnouncement(input, { id: user.id, name: user.fullName || user.username })),
    /** Снять (история остаётся) */
    remove: manage.input(announcementIdSchema).handler(async ({ input, context }) => {
      await removeAnnouncement(input.id, context.user.id);
      return { ok: true as const };
    }),
  },
};
