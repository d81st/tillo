/**
 * Абонементы — одно описание на сервер и экран (учебник, глава 14): без библиотек, экран импортирует отсюда.
 * Даты — Date (серверные функции передают их датами).
 */

/** Тариф абонемента: что продаём */
export interface MembershipPlan {
  id: number;
  name: string;
  minutes: number;
  price: number;
  validDays: number | null;
  zone: string;
  isActive: boolean;
  sortOrder: number;
}

/** Абонемент клиента: остаток минут и до какого числа */
export interface Membership {
  id: number;
  customerId: number;
  customerName: string;
  customerPhone: string;
  name: string;
  minutesTotal: number;
  minutesLeft: number;
  price: number;
  zone: string;
  expiresAt: Date | null;
  soldAt: Date;
  soldBy: string | null;
  /** active — можно тратить; used — минуты кончились; expired — срок вышел; cancelled — отменён */
  state: 'active' | 'used' | 'expired' | 'cancelled';
  refundAmount: number;
}
