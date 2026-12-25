import { z } from 'zod';
import { customerRefSchema, settlementSchema } from '@hub/kit';

/** Пакет визитов: 5 стрижек за 300 000, можно только на одну услугу */
export const passPlanSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название').max(60, 'Название — до 60 символов'),
  visits: z.number().int().min(1, 'Хотя бы один визит').max(200),
  price: z.number().int().min(0, 'Цена не может быть отрицательной').max(1_000_000_000),
  validDays: z.number().int().min(1).max(3650).nullable().optional().default(null),
  serviceId: z.number().int().positive().nullable().optional().default(null),
  isActive: z.boolean().optional().default(true),
  sortOrder: z.number().int().optional().default(0),
});

export const sellPassSchema = z.object({
  planId: z.number().int().positive(),
  customer: customerRefSchema,
  settlement: settlementSchema.default({ payments: [] }),
  payRest: z.enum(['cash', 'card']).optional(),
});

export const cancelPassSchema = z.object({
  reason: z.string().trim().min(2, 'Укажите причину').max(200),
  refund: z.number().int().min(0).optional(),
  refundMethod: z.enum(['cash', 'card']).optional().default('cash'),
});

const id = z.number().int().positive();

export const savePassPlanSchema = passPlanSchema.extend({ id: id.optional() });
export const customerIdSchema = z.object({ customerId: id });
export const cancelPassInputSchema = cancelPassSchema.extend({ id });
export const listPassesSchema = z.object({ q: z.string().trim().max(60).optional().default('') });
