import { z } from 'zod';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата срока — ГГГГ-ММ-ДД');

/** Заказ поставщику: товар ещё не приехал, остаток не меняется. */
export const supplierOrderSchema = z.object({
  supplierId: z.number().int().positive(),
  note: z.string().trim().max(200).optional().default(''),
  items: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        qty: z.number().int().min(1).max(10_000_000),
        unitCost: z.number().int().min(0).max(1_000_000_000),
        expiresOn: day.nullable().optional(),
      }),
    )
    .min(1, 'Добавьте хотя бы один товар')
    .max(200),
});

export const receiveOrderSchema = z.object({
  paidMethod: z.enum(['cash', 'card']).nullable().optional().default(null),
  paidAmount: z.number().int().min(0).optional(),
});
