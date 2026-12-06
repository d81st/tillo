export const EXPERTISE_STATUSES = ['new', 'inspection', 'in_work', 'ready', 'issued', 'cancelled'] as const;
export type ExpertiseStatus = (typeof EXPERTISE_STATUSES)[number];

/** Что может отметить эксперт сам: ход работы, но не выдачу и не отмену — их решает офис */
export const EXPERT_STATUSES: readonly ExpertiseStatus[] = ['inspection', 'in_work', 'ready'];

export interface ExpertiseCase {
  id: number;
  number: string;
  receivedOn: string;
  /** Дата заключения; null — день приёма */
  reportedOn: string | null;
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
  /** Эксперт-подписант (запись в списке экспертов) */
  expertId: number | null;
  expertName: string | null;
  /** Сотрудник, который видит дело как «своё» (у эксперта «по имени» его нет) */
  expertUserId: number | null;
  /** Только в списке дел: заключение выдавали (скачивали), и с тех пор дело менялось */
  conclusionIssued?: boolean;
  editedAfterIssue?: boolean;
  /** Только в списке, у дел в работе: сколько пунктов заключения не заполнено (0 — всё заполнено) */
  missingCount?: number;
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
  /** Нагрузка по экспертам (только офису): в работе и выдано в этом месяце */
  byExpert: Array<{ name: string; open: number; issuedMonth: number }>;
}

export interface ExpertiseExpert {
  id: number;
  name: string;
  /** Привязан к сотруднику с ролью «Эксперт» (видит свои дела); иначе — просто имя */
  userLinked: boolean;
  active: boolean;
  /** Сколько дел подписано этим экспертом */
  cases: number;
}
