import type { TrustStatus } from '../../shared/types';

export interface CreditHistory {
  debtsCount: number;
  totalBorrowed: number;
  closedCount: number;
  onTimeCount: number;
  writtenOffCount: number;
  onTimeRate: number | null;
  avgDaysToRepay: number | null;
  maxOverdueDays: number;
  currentOverdueDays: number;
  balance: number;
  nextDueDate: string | null;
  suggestedStatus: TrustStatus;
  suggestion: string;
}

export interface CustomerRef {
  id: number;
  name: string;
  phone: string;
  trustStatus: TrustStatus;
}

export interface Customer {
  id: number;
  name: string;
  phone: string;
  note: string;
  defaultDiscountPct: number;
  isActive: boolean;
  createdAt: string;
  debt: number;
  trustStatus: TrustStatus;
  /** Личный лимит; null — лимит по статусу из настроек клуба */
  personalLimit: number | null;
  guarantorId: number | null;
  consentAt: string | null;
  visits?: number;
  lastVisit?: string | null;
  /** Клиент другого бизнеса группы (общие клиенты): название того бизнеса */
  fromGroup?: string;
}

/** Карточка клиента: данные, лимит, кредитная история, поручитель и последние визиты */
export interface CustomerDetail extends Customer {
  limit: number;
  credit: CreditHistory;
  guarantor: CustomerRef | null;
  sessions: Array<{ id: number; startedAt: string; minutes: number; total: number; paymentMethod: string; stationName: string }>;
}
