import { z } from 'zod';

export const openOrderSchema = z.object({
  tableId: z.number().int().nullable().optional().default(null),
  guests: z.number().int().min(0).max(100).optional().default(0),
  label: z.string().trim().max(60).optional().default(''),
  note: z.string().trim().max(300).optional().default(''),
});

export const addItemSchema = z.object({
  productId: z.number().int(),
  qty: z.number().int().min(1).max(99).optional().default(1),
  note: z.string().trim().max(120).optional().default(''),
  // Выбранные варианты и добавки блюда (id из меню)
  options: z.array(z.number().int()).max(20).optional().default([]),
});

export const updateItemSchema = z.object({ qty: z.number().int().min(1).max(99).optional(), note: z.string().trim().max(120).optional() });

export const cancelItemSchema = z.object({ reason: z.string().trim().max(200).optional().default('') });

export const moveOrderSchema = z.object({ tableId: z.number().int().nullable() });

export const cancelOrderSchema = z.object({ reason: z.string().trim().max(200).optional().default('') });

const id = z.number().int().positive();

export const orderIdSchema = z.object({ id });
export const addItemInputSchema = addItemSchema.extend({ id });
export const updateItemInputSchema = updateItemSchema.extend({ itemId: id });
export const cancelItemInputSchema = cancelItemSchema.extend({ itemId: id });
export const moveOrderInputSchema = moveOrderSchema.extend({ id });
export const cancelOrderInputSchema = cancelOrderSchema.extend({ id });
