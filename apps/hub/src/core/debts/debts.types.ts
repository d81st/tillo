import type { CreditHistory, TrustStatus } from '../lib/credit.js';

/**
 * Ответы функций долгов (`debts.server.ts`) — описаны здесь, один раз. Даты у сервиса — `Date`; функции отдают их строками
 * через `isoDates`, и экран берёт тип оттуда (`rpc.debts.*`).
 */

/** Должник в списке: сумма долгов, оплачено, списано, остаток */
export interface Debtor {
  customerId: number;
  name: string;
  phone: string;
  amount: number;
  paid: number;
  writtenOff: number;
  remaining: number;
  debtsCount: number;
  oldestAt: Date | null;
  lastAt: Date;
  dueDate: Date | null;
  createdBy: string | null;
  /** Погашений, которые ещё не утвердил владелец */
  unapproved: number;
}

type ReviewStatus = 'pending' | 'approved' | 'disputed';

/** Погашение на утверждение владельцем («четыре глаза») */
export interface ApprovalRow {
  paymentId: number;
  at: Date;
  amount: number;
  method: 'cash' | 'card';
  shiftId: number | null;
  status: ReviewStatus;
  note: string;
  reviewedAt: Date | null;
  reviewedBy: string | null;
  customerId: number;
  customerName: string;
  customerPhone: string;
  receivedBy: string | null;
  receivedById: number | null;
}

interface CustomerRef {
  id: number;
  name: string;
  phone: string;
  trustStatus: TrustStatus;
}

/** Запись кредитной истории клиента: долг, оплата, списание или исправление */
interface LedgerEvent {
  id: number;
  type: 'debt' | 'payment' | 'writeoff' | 'correction';
  at: Date;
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
  review?: { status: ReviewStatus; note: string; at: Date | null; by: string | null };
}

/** Кредитная история клиента: журнал движений с остатком после каждого, цифры и подсказка статуса */
export interface DebtLedger {
  customer: CustomerRef & { personalLimit: number | null; consentAt: Date | null; guarantor: CustomerRef | null };
  limit: number;
  credit: CreditHistory;
  total: number;
  paid: number;
  writtenOff: number;
  remaining: number;
  oldestActiveAt: Date | null;
  dueDate: string | null;
  events: LedgerEvent[];
}

/** «Кому позвонить»: срок возврата наступил или прошёл */
export interface CallRow {
  customerId: number;
  name: string;
  phone: string;
  trustStatus: TrustStatus;
  balance: number;
  /** ГГГГ-ММ-ДД */
  dueDate: string;
  overdueDays: number;
  lastPaymentAt: Date | null;
  lastReminderAt: Date | null;
  /** Чем кончился последний разговор: не взял трубку, оплатит сегодня, обещал к дате */
  lastReminderOutcome: 'no_answer' | 'today' | 'promised' | null;
  lastReminderPromiseDate: Date | null;
}
