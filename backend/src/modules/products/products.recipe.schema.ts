import { z } from 'zod';

/** Состав блюда целиком: пустой список убирает техкарту */
export const recipeSchema = z.object({
  items: z
    .array(
      z.object({
        ingredientId: z.number().int().positive(),
        // В единицах остатка продукта: граммы у весового, штуки у остальных
        qty: z.number().int().min(1, 'Количество — больше нуля').max(1_000_000, 'Слишком большое количество'),
      }),
    )
    .max(40, 'Не больше 40 продуктов в техкарте'),
});
