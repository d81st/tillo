import { z } from 'zod';

const id = z.number().int().positive();
export const createKeySchema = z.object({
  name: z.string().trim().min(1, 'Назовите ключ: где он будет стоять').max(60, 'Название — до 60 символов'),
  userId: id,
  /** Сколько дней действует; null — пока не отзовут */
  days: z.union([z.literal(30), z.literal(90), z.literal(365), z.null()]),
});
export type CreateKeyInput = z.infer<typeof createKeySchema>;
export const keyIdSchema = z.object({ id });

export const sessionSchema = z.object({ username: z.string().min(1, 'Введите логин').max(100), password: z.string().min(1, 'Введите пароль').max(200) });
