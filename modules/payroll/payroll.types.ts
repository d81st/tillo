/**
 * Данные «Зарплаты» — одно описание на сервер и экран (учебник, главы 7–8): типы без библиотек, экран импортирует
 * отсюда. Даты — Date: серверные функции передают их датами.
 */

export type EntryKind = 'bonus' | 'penalty' | 'advance' | 'payout';

export interface PayrollEntry {
  id: number;
  kind: EntryKind;
  amount: number;
  method: 'cash' | 'card' | null;
  note: string;
  createdAt: Date;
  createdBy: string | null;
  voidedAt: Date | null;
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
  /** Процент мастера с оплаченных визитов и оплата учителю учебного центра */
  commission: number;
  visits: number;
  /** Проведённые занятия (учебный центр) */
  lessons: number;
  bonus: number;
  penalty: number;
  /** Начислено: оклад + смены + процент + премии − штрафы */
  accrued: number;
  advance: number;
  payout: number;
  /** К выплате: начислено − авансы − выплаты (меньше нуля — переплата) */
  due: number;
  entries: PayrollEntry[];
}

export interface PayrollView {
  month: string;
  rows: PayrollRow[];
  totals: { accrued: number; paid: number; due: number };
}
