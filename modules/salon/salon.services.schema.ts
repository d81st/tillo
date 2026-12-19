import { z } from 'zod';

/** Материалы услуги целиком: краска 60 г, перчатки 1 шт. Пустой список убирает расход */
const materialsSchema = z.object({
  items: z
    .array(
      z.object({
        ingredientId: z.number().int().positive(),
        qty: z.number().int().min(1, 'Количество — больше нуля').max(1_000_000, 'Слишком большое количество'),
      }),
    )
    .max(40, 'Не больше 40 материалов у услуги'),
});

export const serviceSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название услуги').max(80, 'Название — до 80 символов'),
  category: z.string().trim().max(40).optional().default(''),
  price: z.number().int().min(0, 'Цена не может быть отрицательной'),
  durationMin: z.number().int().min(5, 'Длительность — от 5 минут').max(600, 'Длительность — до 10 часов'),
  commissionPct: z.number().min(0).max(100, 'Процент — до 100').nullable().optional().default(null),
  isActive: z.boolean().optional().default(true),
  sortOrder: z.number().int().optional().default(0),
  ikpu: z.string().trim().regex(/^$|^\d{1,17}$/, 'ИКПУ — до 17 цифр').optional().default(''),
});

const id = z.number().int().positive();

/** Новая услуга (без id) или изменение */
export const saveServiceSchema = serviceSchema.extend({ id: id.optional() });
export const materialsInputSchema = materialsSchema.extend({ id });
