import type { CreditHistory, CustomerRef } from '../customers';
import type { TrustStatus } from '../../shared/types';

export interface Debtor {
  customerId: number;
  name: string;
  phone: string;
  amount: number;
  paid: number;
  writtenOff: number;
  remaining: number;
  debtsCount: number;
  oldestAt: string | null;
  lastAt: string;
  dueDate: string | null;
  createdBy: string | null;
  /** Погашений, которые ещё не утвердил владелец */
  unapproved: number;
}

export type ReviewStatus = 'pending' | 'approved' | 'disputed';

export interface ApprovalRow {
  paymentId: number;
  at: string;
  amount: number;
  method: 'cash' | 'card';
  shiftId: number | null;
  status: ReviewStatus;
  note: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  customerId: number;
  customerName: string;
  customerPhone: string;
  receivedBy: string | null;
  receivedById: number | null;
}

export interface DebtHistory {
  customer: CustomerRef & { personalLimit: number | null; consentAt: string | null; guarantor: CustomerRef | null };
  limit: number;
  credit: CreditHistory;
  total: number;
  paid: number;
  writtenOff: number;
  remaining: number;
  oldestActiveAt: string | null;
  dueDate: string | null;
  events: Array<{
    id: number;
    type: 'debt' | 'payment' | 'writeoff' | 'correction';
    at: string;
    /** Плюс — долг вырос, минус — уменьшился */
    amount: number;
    /** Остаток после этой записи */
    balance: number;
    title: string;
    user: string | null;
    debtId: number;
    paymentId?: number;
    method?: string;
    canVoid: boolean;
    debtRemaining?: number;
    review?: { status: ReviewStatus; note: string; at: string | null; by: string | null };
  }>;
}

export interface CallRow {
  customerId: number;
  name: string;
  phone: string;
  trustStatus: TrustStatus;
  balance: number;
  dueDate: string;
  overdueDays: number;
  lastPaymentAt: string | null;
  lastReminderAt: string | null;
  /** Чем кончился последний разговор: не взял трубку, оплатит сегодня, обещал к дате */
  lastReminderOutcome?: 'no_answer' | 'today' | 'promised' | null;
  lastReminderPromiseDate?: string | null;
}
