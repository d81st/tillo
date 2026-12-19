export type __PASCAL__Status = 'new' | 'in_work' | 'done' | 'cancelled';

export const __UPPER___STATUS_LABELS: Record<__PASCAL__Status, string> = {
  new: 'Новое',
  in_work: 'В работе',
  done: 'Готово',
  cancelled: 'Отменено',
};

export interface __PASCAL__Item {
  id: number;
  title: string;
  note: string;
  amount: number;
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
  open: number;
  unpaid: number;
}
