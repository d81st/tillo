import { z } from 'zod';

export const createReceiptSchema = z.object({
  supplier: z.string().trim().max(80).optional().default(''),
  // Поставщик из справочника; иначе — по названию (найдём или заведём)
  supplierId: z.number().int().positive().optional(),
  items: z
    .array(
      z.object({
        productId: z.number().int(),
        // Штуки или граммы (товар на вес); цена — за штуку или за кг
        qty: z.number().int().min(1, 'Количество — от 1').max(10_000_000),
        unitCost: z.number().int().min(0).max(1_000_000_000),
      }),
    )
    .min(1, 'Добавьте хотя бы один товар')
    .max(200, 'Не больше 200 позиций'),
  paidMethod: z.enum(['cash', 'card']).nullable().optional().default(null),
  // Оплачено сейчас (частично); без суммы при выбранной оплате — весь приход. Остаток — долг поставщику
  paidAmount: z.number().int().min(0).optional(),
  comment: z.string().trim().max(300).optional().default(''),
});
