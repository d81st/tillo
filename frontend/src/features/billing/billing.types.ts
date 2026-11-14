import type { Subscription } from '../../shared/types';

/** Тариф подписки на Tillo */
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
  periodFrom: string;
  periodTo: string;
  note: string;
  createdAt: string;
}

/** Вкладка «Подписка» у владельца */
export interface MySubscription {
  subscription: Subscription;
  plans: BillingPlan[];
  payContact: string;
  graceDays: number;
  payments: BillingPayment[];
}

export interface PlatformSettings {
  signupOpen: boolean;
  trialDays: number;
  graceDays: number;
  payContact: string;
}

/** Вкладка «Подписка и тарифы» у администратора системы */
export interface PlatformBilling {
  settings: PlatformSettings;
  plans: BillingPlan[];
}
