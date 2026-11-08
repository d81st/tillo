import { z } from 'zod';
import { settlementSchema } from '../../core/settlement.js';

export const payOrderSchema = z.object({
  settlement: settlementSchema.default({ payments: [] }),
  payRest: z.enum(['cash', 'card']).optional(),
  discount: z
    .object({ amount: z.number().int().min(0).optional(), percent: z.number().int().min(0).max(100).optional(), reason: z.string().trim().max(200).default('') })
    .optional(),
});
