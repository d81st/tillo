import { z } from 'zod';

export const tableSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название стола').max(40),
  zone: z.string().trim().max(40).optional().default(''),
  seats: z.number().int().min(1, 'Мест — от 1').max(100).optional().default(4),
  sortOrder: z.number().int().optional().default(0),
  isActive: z.boolean().optional().default(true),
});
