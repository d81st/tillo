import { z } from 'zod';

export const supplierSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название поставщика').max(80, 'Название — до 80 символов'),
  phone: z.string().trim().max(20, 'Телефон — до 20 символов').optional().default(''),
  note: z.string().trim().max(200, 'Заметка — до 200 символов').optional().default(''),
  isActive: z.boolean().optional().default(true),
});
export type SupplierInput = z.infer<typeof supplierSchema>;

export const paySupplierSchema = z.object({
  amount: z.number().int().min(1, 'Укажите сумму').max(10_000_000_000),
  method: z.enum(['cash', 'card']),
  note: z.string().trim().max(200).optional().default(''),
});
export type PaySupplierInput = z.infer<typeof paySupplierSchema>;
