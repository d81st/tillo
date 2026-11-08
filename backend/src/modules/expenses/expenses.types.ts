export interface ExpenseView {
  id: number;
  amount: number;
  category: string;
  paymentMethod: 'cash' | 'card';
  comment: string;
  createdAt: Date;
  shiftId: number | null;
  createdBy: string | null;
}

export interface ExpenseList {
  rows: ExpenseView[];
  total: number;
  cash: number;
  card: number;
  byCategory: Array<{ category: string; total: number }>;
}
