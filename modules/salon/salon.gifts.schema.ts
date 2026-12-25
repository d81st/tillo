import { z } from 'zod';
import { customerRefSchema, settlementSchema } from '@hub/kit';

/** Продажа сертификата на сумму. Клиент-покупатель не обязателен: карту могут подарить. */
export const sellGiftSchema = z.object({
  amount: z.number().int().min(1000, 'Сертификат — от 1 000 сум').max(1_000_000_000),
  recipientName: z.string().trim().max(80).optional().default(''),
  validDays: z.number().int().min(1).max(3650).nullable().optional().default(null),
  customer: customerRefSchema.optional(),
  settlement: settlementSchema.default({ payments: [] }),
  payRest: z.enum(['cash', 'card']).optional(),
});

export const cancelGiftSchema = z.object({
  reason: z.string().trim().min(2, 'Укажите причину').max(200),
  refund: z.number().int().min(0).optional(),
  refundMethod: z.enum(['cash', 'card']).optional().default('cash'),
});

const id = z.number().int().positive();

export const lookupGiftSchema = z.object({ code: z.string().max(40) });
export const cancelGiftInputSchema = cancelGiftSchema.extend({ id });
export const listGiftsSchema = z.object({ q: z.string().trim().max(60).optional().default('') });
