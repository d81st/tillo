import { z } from 'zod';

/** Месяц расчёта: «2026-11» */
export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Месяц в формате ГГГГ-ММ');

/** Ставки сотрудника: оклад в месяц и оплата за открытую им смену */
export const staffPaySchema = z.object({
  monthly: z.number().int().min(0, 'Оклад не может быть отрицательным').max(1_000_000_000),
  perShift: z.number().int().min(0, 'Ставка не может быть отрицательной').max(100_000_000),
});

/** Премия, штраф, аванс или выплата за месяц */
export const entrySchema = z.object({
  userId: z.number().int().positive(),
  month: monthSchema,
  kind: z.enum(['bonus', 'penalty', 'advance', 'payout']),
  amount: z.number().int().min(1, 'Сумма — больше нуля').max(1_000_000_000),
  method: z.enum(['cash', 'card']).optional(),
  note: z.string().trim().max(200).optional().default(''),
});
