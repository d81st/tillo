import { z } from 'zod';

export const payDebtSchema = z.object({
  amount: z.number().int().positive('Сумма должна быть больше нуля'),
  method: z.enum(['cash', 'card'], { errorMap: () => ({ message: 'Выберите способ оплаты' }) }),
});

export const writeOffDebtSchema = z.object({ reason: z.string().trim().min(2, 'Укажите причину списания').max(200), amount: z.number().int().positive().optional() });
