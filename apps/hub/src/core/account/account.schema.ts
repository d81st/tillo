import { z } from 'zod';
import { INDUSTRIES } from '../lib/settings.js';

export const newBusinessSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название').max(60),
  industry: z.enum(INDUSTRIES, { message: 'Выберите вид бизнеса' }),
});

export const linkSchema = z.object({ username: z.string().trim().min(1, 'Введите логин'), password: z.string().min(1, 'Введите пароль') });

export type NewBusinessInput = z.infer<typeof newBusinessSchema>;
export type LinkInput = z.infer<typeof linkSchema>;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата в формате ГГГГ-ММ-ДД');
/** Период сводки «Все мои бизнесы»: без дат — сегодня, без конца — один день */
export const overviewSchema = z.object({ from: day.optional(), to: day.optional() });
