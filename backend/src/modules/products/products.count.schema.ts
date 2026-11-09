import { z } from 'zod';

/** Начать ревизию: где считаем и, если нужно, только одну категорию */
export const startCountSchema = z.object({
  location: z.enum(['bar', 'warehouse']).optional().default('bar'),
  category: z.string().trim().max(40).optional().default(''),
  note: z.string().trim().max(200).optional().default(''),
});

/** Посчитали товар: штуки или граммы (товар на вес); null — снять отметку «посчитано» */
export const countItemSchema = z.object({
  countedQty: z.number().int().min(0, 'Количество не может быть меньше нуля').max(100_000_000, 'Слишком большое количество').nullable(),
});
