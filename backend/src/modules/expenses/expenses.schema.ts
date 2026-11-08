import { z } from 'zod';

export const EXPENSE_CATEGORIES = ['purchase', 'salary', 'rent', 'utilities', 'other'] as const;

export const createExpenseSchema = z.object({
  amount: z.number().int().positive('Сумма должна быть больше нуля'),
  category: z.enum(EXPENSE_CATEGORIES),
  paymentMethod: z.enum(['cash', 'card'], { errorMap: () => ({ message: 'Выберите способ оплаты' }) }),
  comment: z.string().trim().max(300).optional().default(''),
});
export type CreateExpenseInput = z.infer<typeof createExpenseSchema>;

/** Фильтр списка: смена или период (по умолчанию сегодня), категория, способ оплаты */
export interface ExpenseFilter {
  shiftId?: number;
  from?: string;
  to?: string;
  category?: string;
  method?: string;
}
