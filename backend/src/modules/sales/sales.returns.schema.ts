import { z } from 'zod';

export const createReturnSchema = z.object({
  items: z
    .array(z.object({ saleItemId: z.number().int(), qty: z.number().int().min(1).max(100_000), restock: z.boolean() }))
    .min(1, 'Выберите, что возвращают')
    .max(100),
  method: z.enum(['cash', 'card']),
  reason: z.string().trim().min(2, 'Укажите причину возврата').max(200),
});
