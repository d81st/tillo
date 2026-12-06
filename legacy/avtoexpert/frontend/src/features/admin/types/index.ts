export interface AdminReport {
  id: string;
  reportNumber: string | null;
  reportDate: string | null;
  status: string;
  currentStep: number;
  grandTotal: number | null;
  licensePlate: string | null;
  ownerName: string | null;
  creatorId: string;
  /** ФИО работника, которому принадлежит заключение. */
  creatorName: string | null;
  updatedAt: string | null;
  issuedAt: string | null;
  editedAfterIssue: boolean;
}

export type CreatorRole = 'creator' | 'admin';

/** Сотрудник в админке: учётная запись и сводка активности. */
export interface AdminCreator {
  id: string;
  login: string;
  full_name: string;
  role: CreatorRole;
  created_at: string;
  /** Отключён (уволился): войти не может, заключения остаются. */
  disabled_at: string | null;
  /** Ещё не сменил временный пароль. */
  must_change_password: boolean;
  report_count: number;
  last_active_at: string | null;
  live_sessions: number;
}

export interface NewCreatorInput {
  login: string;
  full_name: string;
  role: CreatorRole;
}

export type AdminTab = 'reports' | 'creators' | 'events' | 'template';

export const ADMIN_TABS: readonly AdminTab[] = ['reports', 'creators', 'events', 'template'];

export interface AdminPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export type ReportIssueFilter = 'issued' | 'edited';

export interface AdminReportsQueryParams {
  page?: number;
  limit?: number;
  search?: string;
  status?: 'incomplete' | 'complete';
  /** Только заключения этого работника. */
  creatorId?: string;
  /** Дата заключения, 'YYYY-MM-DD', включительно. */
  dateFrom?: string;
  dateTo?: string;
  /** `issued` — документ скачивали; `edited` — менялось после скачивания. */
  issue?: ReportIssueFilter;
}

/** Карточка работника (`GET /api/admin/creators/:id`). */
export interface CreatorCard {
  id: string;
  login: string;
  fullName: string;
  role: CreatorRole;
  createdAt: string | null;
  disabledAt: string | null;
  mustChangePassword: boolean;
  passwordChangedAt: string | null;
  reports: {
    total: number;
    complete: number;
    incomplete: number;
    issued: number;
    edited: number;
    lastUpdatedAt: string | null;
  };
  experts: { id: string; fullName: string; reportCount: number }[];
  sessions: {
    id: string;
    browser: string;
    os: string;
    mobile: boolean;
    ip: string | null;
    created_at: string;
    last_used_at: string;
  }[];
}
