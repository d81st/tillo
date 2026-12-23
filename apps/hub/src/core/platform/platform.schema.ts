import { INDUSTRIES } from '../lib/settings.js';
import { z } from 'zod';
import { EXTRA_KEYS } from '../lib/extras.js';

export const usernameSchema = z
  .string()
  .trim()
  .min(3, 'Логин — минимум 3 символа')
  .max(30)
  .regex(/^[a-zA-Z0-9_.-]+$/, 'Логин — только латиница, цифры и _ . -');

export const createBusinessSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название клуба').max(60),
  ownerUsername: usernameSchema,
  ownerFullName: z.string().trim().min(1, 'Укажите имя владельца').max(100),
  // Отрасль: владелец может уточнить её при первом входе
  industry: z.enum(INDUSTRIES).optional(),
});

const renameBusinessSchema = z.object({ name: z.string().trim().min(1, 'Укажите название клуба').max(60) });

const businessStatusSchema = z.object({ reason: z.string().trim().max(300).optional().default('') });

export type CreateBusinessInput = z.infer<typeof createBusinessSchema>;

const id = z.number().int().positive();
export const businessIdSchema = z.object({ id });
export const renameInputSchema = renameBusinessSchema.extend({ id });
export const statusInputSchema = businessStatusSchema.extend({ id });

/** Услуга за доплату: подключить или отключить */
export const extraInputSchema = z.object({ id: z.number().int().positive(), extra: z.enum(EXTRA_KEYS), on: z.boolean() });
