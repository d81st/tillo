export type EntryKind = 'bonus' | 'penalty' | 'advance' | 'payout';

export interface PayrollEntry {
  id: number;
  kind: EntryKind;
  amount: number;
  method: 'cash' | 'card' | null;
  note: string;
  createdAt: string;
  createdBy: string | null;
  voidedAt: string | null;
}

/** Расчёт сотрудника за месяц */
export interface PayrollRow {
  userId: number;
  name: string;
  username: string;
  role: string;
  isActive: boolean;
  monthly: number;
  perShift: number;
  shifts: number;
  shiftsPay: number;
  commission: number;
  visits: number;
  /** Проведённые занятия (учебный центр) */
  lessons?: number;
  bonus: number;
  penalty: number;
  accrued: number;
  advance: number;
  payout: number;
  due: number;
  entries: PayrollEntry[];
}

export interface PayrollView {
  month: string;
  rows: PayrollRow[];
  totals: { accrued: number; paid: number; due: number };
}
