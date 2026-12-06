import type { CaseDetails, Missing, NormColumn, ReportTotals } from '@expertise-valuation';

export type ExpertiseStatus = 'new' | 'inspection' | 'in_work' | 'ready' | 'issued' | 'cancelled';

export const EXPERTISE_STATUS_LABELS: Record<ExpertiseStatus, string> = {
  new: 'Принято',
  inspection: 'Осмотр',
  in_work: 'Готовим заключение',
  ready: 'Готово к выдаче',
  issued: 'Выдано',
  cancelled: 'Отменено',
};

/** Что может отметить эксперт сам; остальное — офис */
export const EXPERT_STATUSES: ExpertiseStatus[] = ['inspection', 'in_work', 'ready'];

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
  fee: number;
  settled: number;
  status: ExpertiseStatus;
  customerId: number | null;
  customerName: string | null;
  customerPhone: string | null;
  /** Эксперт-подписант из списка экспертов */
  expertId: number | null;
  expertName: string | null;
  expertUserId: number | null;
  /** Только в списке дел: заключение выдавали (скачивали) и менялось ли дело после этого */
  conclusionIssued?: boolean;
  editedAfterIssue?: boolean;
  /** Только в списке, у дел в работе: сколько пунктов заключения не заполнено (0 — всё заполнено) */
  missingCount?: number;
  issuedAt: string | null;
  createdAt: string;
}

export interface ExpertiseList {
  cases: ExpertiseCase[];
  open: number;
  ready: number;
  unpaid: number;
  mineOnly: boolean;
  /** Нагрузка по экспертам (только офису) */
  byExpert: Array<{ name: string; open: number; issuedMonth: number }>;
}

export interface ExpertiseExpert {
  id: number;
  name: string;
  /** Привязан к сотруднику с ролью «Эксперт» (видит свои дела); иначе — просто имя */
  userLinked: boolean;
  active: boolean;
  cases: number;
}

export interface ConclusionState {
  ready: boolean;
  issued: boolean;
  issuedAt: string | null;
  issuedBy: string | null;
  editedAfterIssue: boolean;
}

/** Дело с данными заключения и итогами (GET /api/expertise/cases/:id) */
export interface ExpertiseDetail {
  case: ExpertiseCase;
  details: CaseDetails;
  totals: ReportTotals;
  /** Что ещё не заполнено; пусто — заключение полное */
  missing: Missing[];
  /** Заключение в Word: можно ли скачать, выдавали ли, менялось ли после */
  conclusion: ConclusionState;
  canEdit: boolean;
}

export type NormKind = 'removal' | 'repair' | 'geometry' | 'paint' | 'polish';

export interface NormItem {
  n: number;
  section: string;
  group: string;
  part: string;
  operation: string;
  kind: NormKind;
  titleUz: string;
  hours: number;
}

export interface NormsResponse {
  column: NormColumn | null;
  label: string | null;
  byAnalog: boolean;
  manual: boolean;
  suggested: { column: NormColumn; label: string; byAnalog: boolean } | null;
  source: string;
  items: NormItem[];
}
