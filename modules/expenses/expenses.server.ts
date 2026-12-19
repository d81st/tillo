import { fn } from '@hub/kit';
import { createExpenseSchema, expenseIdSchema, listExpensesSchema } from './expenses.schema.js';
import { createExpense, deleteExpense, listExpenses } from './expenses.service.js';

/**
 * Серверные функции «Расходов» (учебник, глава 7): экран вызывает `rpc.expenses.list({ from, to })` и т. д.
 * Модуль, права и тема живых данных — в описании функции; вход проверяет схема; работа с базой — expenses.service.ts.
 */
const expenses = fn.meta({ module: 'expenses', live: ['expenses'] });

export const expensesFns = {
  /** Список за период или смену с итогами по категориям и способам оплаты */
  list: expenses
    .meta({ perms: ['expenses.manage', 'reports.view'] })
    .route({ method: 'GET' })
    .input(listExpensesSchema)
    .handler(({ input }) => listExpenses(input)),

  /** Новый расход; при открытой смене — в её кассу */
  create: expenses
    .meta({ perms: ['expenses.manage'] })
    .input(createExpenseSchema)
    .handler(({ input, context }) => createExpense(input, context.user.id)),

  /** Удалить (мягко); расход сданной смены — нельзя */
  remove: expenses
    .meta({ perms: ['expenses.manage'] })
    .input(expenseIdSchema)
    .handler(async ({ input, context }) => {
      await deleteExpense(input.id, context.user.id);
      return { ok: true as const };
    }),
};
