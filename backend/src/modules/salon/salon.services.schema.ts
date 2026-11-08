import { z } from 'zod';

export const serviceSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название услуги').max(80, 'Название — до 80 символов'),
  category: z.string().trim().max(40).optional().default(''),
  price: z.number().int().min(0, 'Цена не может быть отрицательной'),
  durationMin: z.number().int().min(5, 'Длительность — от 5 минут').max(600, 'Длительность — до 10 часов'),
  commissionPct: z.number().min(0).max(100, 'Процент — до 100').nullable().optional().default(null),
  isActive: z.boolean().optional().default(true),
  sortOrder: z.number().int().optional().default(0),
});
