import { z } from 'zod';

export const loginSchema = z.object({ username: z.string().min(1), password: z.string().min(1) });

export const switchSchema = z.object({ businessId: z.number().int().positive() });

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Введите текущий пароль'),
  newPassword: z.string().min(8, 'Новый пароль — минимум 8 символов'),
});
