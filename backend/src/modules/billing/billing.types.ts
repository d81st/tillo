import type { PlatformSettings } from '../../core/platform.js';
import type { Subscription } from '../../core/subscription.js';

export interface BillingPlan {
  id: number;
  name: string;
  /** Сум в месяц */
  price: number;
  description: string;
  isActive: boolean;
}

export interface BillingPayment {
  id: number;
  planName: string;
  months: number;
  amount: number;
  periodFrom: Date;
  periodTo: Date;
  note: string;
  createdAt: Date;
}

/** Вкладка «Подписка» у владельца */
export interface MySubscription {
  subscription: Subscription;
  plans: BillingPlan[];
  payContact: string;
  graceDays: number;
  payments: BillingPayment[];
}

/** Вкладка «Подписки и тарифы» у администратора системы */
export interface PlatformBilling {
  settings: PlatformSettings;
  plans: BillingPlan[];
}
