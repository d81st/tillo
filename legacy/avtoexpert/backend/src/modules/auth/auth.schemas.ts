import { z } from 'zod';

export const loginSchema = z.object({
  login: z.string().trim().min(1),
  password: z.string().min(1),
});

/** Длина проверяется грубо; правила нового пароля — `password.ts`. */
export const passwordChangeSchema = z.object({
  current_password: z.string().min(1).max(200),
  new_password: z.string().min(1).max(200),
});
