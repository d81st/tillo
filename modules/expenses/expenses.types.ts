/**
 * Данные «Расходов» — одно описание на сервер и экран (учебник, глава 7): постоянные и типы без библиотек, экран
 * импортирует отсюда и значения. Поле переименовали здесь — проверка типов укажет все места на обеих сторонах.
 */

export const EXPENSE_CATEGORIES = ['purchase', 'salary', 'rent', 'utilities', 'other'] as const;
/** prize — приз турнира: такой расход записывают «Турниры», вручную его не выбирают */
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number] | 'prize';
export type ExpensePayMethod = 'cash' | 'card';

export interface Expense {
  id: number;
  amount: number;
  category: ExpenseCategory;
  paymentMethod: ExpensePayMethod;
  comment: string;
  /** Дата — датой: серверные функции передают Date как есть (в отличие от JSON адресов) */
  createdAt: Date;
  shiftId: number | null;
  createdBy: string | null;
}

export interface ExpenseList {
  rows: Expense[];
  total: number;
  cash: number;
  card: number;
  byCategory: Array<{ category: ExpenseCategory; total: number }>;
}
