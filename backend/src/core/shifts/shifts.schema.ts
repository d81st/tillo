import { z } from 'zod';

export const openShiftSchema = z.object({
  cashStart: z.number().int().min(0, 'Сумма не может быть отрицательной'),
  note: z.string().max(300).optional().default(''),
  checklist: z.array(z.string().max(80)).max(20).optional().default([]),
});

export const cashMovementSchema = z.object({
  kind: z.enum(['withdrawal', 'deposit']),
  amount: z.number().int().positive('Сумма должна быть больше нуля'),
  comment: z.string().trim().max(200).optional().default(''),
});

export const closeShiftSchema = z.object({
  cashActual: z.number().int().min(0),
  note: z.string().max(500).optional().default(''),
  handoverNote: z.string().trim().max(1000, 'Записка — до 1000 символов').optional().default(''),
  checklist: z.array(z.string().max(80)).max(20).optional().default([]),
  // Ревизия бара: сколько каждого товара по факту на баре
  // Штуки или граммы (товар на вес)
  barCount: z.array(z.object({ productId: z.number().int(), actual: z.number().int().min(0, 'Остаток по факту не может быть меньше нуля — пересчитайте товар').max(10_000_000) })).max(500).optional(),
});

export const confirmShiftSchema = z.object({ cashActual: z.number().int().min(0).optional(), note: z.string().max(500).optional() });

export type OpenShiftInput = z.infer<typeof openShiftSchema>;
export type CashMovementInput = z.infer<typeof cashMovementSchema>;
export type CloseShiftInput = z.infer<typeof closeShiftSchema>;
export type ConfirmShiftInput = z.infer<typeof confirmShiftSchema>;
