/** __LABEL__ — один файл типов на сервер и экран: запись, список, статусы и их подписи. Время — строкой ISO */
export const __UPPER___STATUSES = ['new', 'in_work', 'done', 'cancelled'] as const;
export type __PASCAL__Status = (typeof __UPPER___STATUSES)[number];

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
