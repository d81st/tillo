import { z } from 'zod';
import { EXPENSE_CATEGORIES } from './expenses.types.js';

/**
 * Проверка входа серверных функций «Расходов» (zod) — только сервер. Экран берёт отсюда разве что типы
 * (`import type`): значение потянуло бы zod в сборку экранов. Постоянные и типы данных — expenses.types.ts.
 */

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Неверная дата');

/** Список: смена или период (по умолчанию — сегодня по времени бизнеса), категория, способ оплаты */
export const listExpensesSchema = z.object({
  shiftId: z.number().int().positive().optional(),
  from: date.optional(),
  to: date.optional(),
  category: z.string().max(30).optional(),
  method: z.enum(['cash', 'card']).optional(),
});
export type ExpenseFilter = z.infer<typeof listExpensesSchema>;

export const createExpenseSchema = z.object({
  amount: z.number().int().positive('Сумма должна быть больше нуля'),
  category: z.enum(EXPENSE_CATEGORIES),
  paymentMethod: z.enum(['cash', 'card'], { error: 'Выберите способ оплаты' }),
  comment: z.string().trim().max(300).optional().default(''),
});
export type CreateExpenseInput = z.input<typeof createExpenseSchema>;

export const expenseIdSchema = z.object({ id: z.number().int().positive() });
