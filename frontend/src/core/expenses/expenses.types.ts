import type { ExpenseCategory, PayMethod } from '../../shared/types';

export interface Expense {
  id: number;
  amount: number;
  category: ExpenseCategory;
  paymentMethod: PayMethod;
  comment: string;
  createdAt: string;
  shiftId: number | null;
  createdBy: string | null;
}
