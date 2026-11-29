import { z } from 'zod';
import { settlementSchema } from '../../core/lib/settlement.js';
import { loyaltyInputSchema } from '../../core/lib/loyalty.js';

export const payOrderSchema = z.object({
  settlement: settlementSchema.default({ payments: [] }),
  payRest: z.enum(['cash', 'card']).optional(),
  discount: z
    .object({ amount: z.number().int().min(0).optional(), percent: z.number().int().min(0).max(100).optional(), reason: z.string().trim().max(200).default('') })
    .optional(),
  /** Чаевые официанту — сверх счёта, отдельным платежом: в кассе, но не выручка заведения */
  /** Баллы гостя: начисление за оплату и списание части счёта */
  loyalty: loyaltyInputSchema.optional(),
  tip: z.object({ amount: z.number().int().min(1, 'Чаевые — больше нуля').max(100_000_000), method: z.enum(['cash', 'card']) }).optional(),
});
