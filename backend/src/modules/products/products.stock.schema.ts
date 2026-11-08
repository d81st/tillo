import { z } from 'zod';

export const moveStockSchema = z.object({
  kind: z.enum(['in', 'writeoff', 'inventory', 'to_bar', 'to_warehouse']),
  // Штуки или граммы (товар на вес): 10 000 000 г = 10 т
  qty: z.number().int().min(0).max(10_000_000),
  location: z.enum(['bar', 'warehouse']).optional(),
  unitCost: z.number().int().min(0).optional(),
  comment: z.string().trim().max(200).optional().default(''),
});
