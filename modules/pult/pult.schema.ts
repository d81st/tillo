import { z } from 'zod';

/** Проверка входа серверных функций пульта (zod) — только сервер */

/** Сколько объявлений может висеть одновременно */
export const MAX_ACTIVE = 20;

export const createAnnouncementSchema = z.object({
  text: z.string().trim().min(1, 'Напишите текст объявления').max(500, 'Объявление — до 500 символов'),
  days: z.number().int().min(1, 'От 1 дня').max(30, 'Не больше 30 дней').nullable().optional(),
});
export type CreateAnnouncementInput = z.infer<typeof createAnnouncementSchema>;

export const announcementIdSchema = z.object({ id: z.number().int().positive() });
