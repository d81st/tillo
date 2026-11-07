import type { PayMethod } from '../features/account/types';

/** Часть расчёта с клиентом: оплата частями и, если не хватает, остаток в долг. Общая для сессий, визитов, заказов и номеров. */
export interface Settlement {
  payments: Array<{ method: PayMethod; amount: number }>;
  debt?: { customerId?: number; customerName?: string; phone?: string; dueDate?: string; reason?: string; overrideReason?: string };
}
