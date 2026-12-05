export const __UPPER___STATUSES = ['new', 'in_work', 'done', 'cancelled'] as const;
export type __PASCAL__Status = (typeof __UPPER___STATUSES)[number];

export interface __PASCAL__Item {
  id: number;
  title: string;
  note: string;
  /** К оплате */
  amount: number;
  /** Уже оплачено или записано в долг */
  settled: number;
  status: __PASCAL__Status;
  customerId: number | null;
  customerName: string | null;
  customerPhone: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface __PASCAL__List {
  items: __PASCAL__Item[];
  /** Сколько записей в работе и сколько денег ещё не оплачено */
  open: number;
  unpaid: number;
}
