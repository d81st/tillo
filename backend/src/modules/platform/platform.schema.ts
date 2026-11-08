import { INDUSTRIES } from '../../core/settings.js';
import { z } from 'zod';

export const usernameSchema = z
  .string()
  .trim()
  .min(3, 'Логин — минимум 3 символа')
  .max(30)
  .regex(/^[a-zA-Z0-9_.-]+$/, 'Логин — только латиница, цифры и _ . -');

export const createClubSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название клуба').max(60),
  ownerUsername: usernameSchema,
  ownerFullName: z.string().trim().min(1, 'Укажите имя владельца').max(100),
  // Отрасль: владелец может уточнить её при первом входе
  industry: z.enum(INDUSTRIES).optional(),
});

export const renameClubSchema = z.object({ name: z.string().trim().min(1, 'Укажите название клуба').max(60) });

export const clubStatusSchema = z.object({ reason: z.string().trim().max(300).optional().default('') });

export type CreateClubInput = z.infer<typeof createClubSchema>;
