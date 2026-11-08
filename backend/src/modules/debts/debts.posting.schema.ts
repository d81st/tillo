import { customerRefSchema } from '../../core/customers.js';
import { z } from 'zod';

export const correctDebtSchema = z.object({
  amount: z.number().int().positive('Сумма должна быть больше нуля'),
  reason: z.string().trim().min(3, 'Укажите причину исправления').max(200),
});

export const createDebtSchema = customerRefSchema.extend({
  amount: z.number().int().positive('Сумма должна быть больше нуля'),
  reason: z.string().trim().max(200).optional().default(''),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  overrideReason: z.string().max(200).optional(),
});
