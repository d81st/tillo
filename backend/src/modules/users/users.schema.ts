import { z } from 'zod';
import { PERMISSIONS } from '../../core/permissions.js';

export const passwordSchema = z.object({ newPassword: z.string().min(8, 'Пароль — минимум 8 символов') });

export const activeSchema = z.object({ isActive: z.boolean() });

export const attachAdminSchema = z.object({ accountId: z.number().int().positive() });

export const ROLES = ['owner', 'admin', 'operator', 'master', 'waiter', 'cook'] as const;

export const baseSchema = z.object({
  fullName: z.string().trim().min(1, 'Укажите имя — иначе в отчётах будет анонимный ID').max(100),
  role: z.enum(ROLES),
  permissions: z.array(z.enum(PERMISSIONS)).optional(),
  discountLimitPct: z.number().int().min(0).max(100).optional().default(0),
  writeoffLimit: z.number().int().min(0).optional().default(0),
  isMaster: z.boolean().optional(),
  commissionPct: z.number().min(0, 'Процент — от 0 до 100').max(100, 'Процент — от 0 до 100').optional(),
});

export const createSchema = baseSchema.extend({
  username: z
    .string()
    .trim()
    .min(3, 'Логин — минимум 3 символа')
    .max(30)
    .regex(/^[a-zA-Z0-9_.-]+$/, 'Логин — только латиница, цифры и _ . -'),
  password: z.string().min(8, 'Пароль — минимум 8 символов'),
});

export type CreateUserInput = z.infer<typeof createSchema>;
export type UpdateUserInput = z.infer<typeof baseSchema>;
