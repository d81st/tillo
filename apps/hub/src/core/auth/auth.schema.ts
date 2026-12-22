import { z } from 'zod';

export const loginSchema = z.object({ username: z.string().min(1), password: z.string().min(1) });

/** Второй шаг входа: билет после верного пароля и 6 цифр из Telegram */
export const loginCodeSchema = z.object({ ticket: z.string().regex(/^[0-9a-f]{64}$/), code: z.string().trim().regex(/^\d{6}$/, 'Код — 6 цифр') });

export const switchSchema = z.object({ businessId: z.number().int().positive() });

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Введите текущий пароль'),
  newPassword: z.string().min(8, 'Новый пароль — минимум 8 символов'),
});
