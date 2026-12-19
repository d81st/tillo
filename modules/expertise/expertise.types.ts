/**
 * Автоэкспертиза — один файл типов на сервер и экран (учебник, глава 20): дело, список дел, эксперты, данные заключения
 * с итогами, нормы времени, подсказки запчастей, история дела. Время — строкой ISO.
 */
import type { CaseDetails, Missing, NormColumn, ReportTotals } from './valuation/index.js';

export const EXPERTISE_STATUSES = ['new', 'inspection', 'in_work', 'ready', 'issued', 'cancelled'] as const;
export type ExpertiseStatus = (typeof EXPERTISE_STATUSES)[number];

/** Что может отметить эксперт сам: ход работы, но не выдачу и не отмену — их решает офис */
export const EXPERT_STATUSES: readonly ExpertiseStatus[] = ['inspection', 'in_work', 'ready'];

export const EXPERTISE_STATUS_LABELS: Record<ExpertiseStatus, string> = {
  new: 'Принято',
  inspection: 'Осмотр',
  in_work: 'Готовим заключение',
  ready: 'Готово к выдаче',
  issued: 'Выдано',
  cancelled: 'Отменено',
};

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

/** Заключение в Word: можно ли скачать, выдавали ли, менялось ли дело после выдачи */
export interface ConclusionState {
  /** Заключение можно скачать: всё заполнено */
  ready: boolean;
  issued: boolean;
  issuedAt: string | null;
  issuedBy: string | null;
  editedAfterIssue: boolean;
}

/** Данные заключения по делу: автомобиль, оценка, повреждения, работы, запчасти, материалы. Суммы считает общий код (valuation) */
export interface ExpertiseDetail {
  case: ExpertiseCase;
  details: CaseDetails;
  totals: ReportTotals;
  /** Что ещё не заполнено; пусто — заключение полное */
  missing: Missing[];
  /** Заключение в Word: можно ли скачать, выдавали ли, менялось ли после */
  conclusion: ConclusionState;
  /** Можно ли менять данные: офис — всегда, эксперт — по своему делу; закрытое дело — только смотреть */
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

/** Нормы времени для модели: колонка сборника (по модели, аналогу или выбранная вручную) и работы */
export interface NormsResponse {
  column: NormColumn | null;
  label: string | null;
  byAnalog: boolean;
  manual: boolean;
  suggested: { column: NormColumn; label: string; byAnalog: boolean } | null;
  source: string;
  items: NormItem[];
}

export interface PartSuggestion {
  name: string;
  /** Последняя цена: по этой модели, если такая запчасть уже была, иначе по любой */
  price: number;
  uses: number;
}

export interface CaseEvent {
  at: string;
  by: string;
  text: string;
}
