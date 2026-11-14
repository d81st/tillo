import { z } from 'zod';
import { usernameSchema } from '../platform/index.js';

export const signupSchema = z.object({
  businessName: z.string().trim().min(1, 'Укажите название бизнеса').max(60, 'Название — до 60 символов'),
  fullName: z.string().trim().min(1, 'Укажите ваше имя').max(100, 'Имя — до 100 символов'),
  phone: z.string().trim().min(1, 'Укажите телефон').max(30, 'Телефон в формате +998 XX XXX XX XX'),
  username: usernameSchema,
  password: z.string().min(8, 'Пароль — минимум 8 символов').max(200, 'Пароль слишком длинный'),
  // Ловушка для ботов: поле скрыто от людей, заполняют его только скрипты
  website: z.string().max(200).optional().default(''),
});

export type SignupInput = z.infer<typeof signupSchema>;
