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

/** Абонемент клиента: остаток минут и срок */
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
  expiresAt: string | null;
  soldAt: string;
  soldBy: string | null;
  state: 'active' | 'used' | 'expired' | 'cancelled';
  refundAmount: number;
}
