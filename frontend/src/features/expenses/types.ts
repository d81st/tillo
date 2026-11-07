import type { PayMethod } from '../account/types';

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
export type ExpenseCategory = 'purchase' | 'salary' | 'rent' | 'utilities' | 'other';
