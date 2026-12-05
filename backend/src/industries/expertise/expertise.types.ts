export const EXPERTISE_STATUSES = ['new', 'inspection', 'in_work', 'ready', 'issued', 'cancelled'] as const;
export type ExpertiseStatus = (typeof EXPERTISE_STATUSES)[number];

/** Что может отметить эксперт сам: ход работы, но не выдачу и не отмену — их решает офис */
export const EXPERT_STATUSES: readonly ExpertiseStatus[] = ['inspection', 'in_work', 'ready'];

export interface ExpertiseCase {
  id: number;
  number: string;
  receivedOn: string;
  carModel: string;
  carYear: number | null;
  plate: string;
  vin: string;
  mileage: number | null;
  ownerName: string;
  purpose: string;
  note: string;
  /** К оплате за заключение */
  fee: number;
  /** Уже оплачено или записано в долг */
  settled: number;
  status: ExpertiseStatus;
  customerId: number | null;
  customerName: string | null;
  customerPhone: string | null;
  expertId: number | null;
  expertName: string | null;
  issuedAt: string | null;
  createdAt: string;
}

export interface ExpertiseList {
  cases: ExpertiseCase[];
  /** Дел в работе (принято, осмотр, заключение), готовых к выдаче и денег, ещё не оплаченных */
  open: number;
  ready: number;
  unpaid: number;
  /** Эксперт видит только свои дела */
  mineOnly: boolean;
}

export interface ExpertiseExpert {
  id: number;
  name: string;
}
