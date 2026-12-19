import { z } from 'zod';
import { customerRefSchema, settlementSchema } from '@hub/kit';

/** Что продаём: 10 часов за 250 000, срок 30 дней, можно только для одной зоны */
export const planSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название').max(60, 'Название — до 60 символов'),
  minutes: z.number().int().min(30, 'Не меньше 30 минут').max(100_000),
  price: z.number().int().min(0, 'Цена не может быть отрицательной').max(1_000_000_000),
  validDays: z.number().int().min(1).max(3650).nullable().optional().default(null),
  zone: z.string().trim().max(40).optional().default(''),
  isActive: z.boolean().optional().default(true),
  sortOrder: z.number().int().optional().default(0),
});

/** Продать абонемент клиенту: деньги сразу (без долга) — наличными, картой или частями */
export const sellSchema = z.object({
  planId: z.number().int().positive(),
  customer: customerRefSchema,
  settlement: settlementSchema.default({ payments: [] }),
  payRest: z.enum(['cash', 'card']).optional(),
});

/** Отменить абонемент: вернуть деньги за неиспользованные минуты (по умолчанию — пропорционально) */
export const cancelSchema = z.object({
  reason: z.string().trim().min(2, 'Укажите причину').max(200),
  refund: z.number().int().min(0).optional(),
  refundMethod: z.enum(['cash', 'card']).optional().default('cash'),
});

export const savePlanSchema = planSchema.extend({ id: z.number().int().positive().optional() });
export const cancelMembershipSchema = cancelSchema.extend({ id: z.number().int().positive() });
/** Поиск проданных: имя или телефон клиента */
export const searchSchema = z.object({ q: z.string().trim().max(100).optional().default('') });
export const customerIdSchema = z.object({ customerId: z.number().int().positive() });
