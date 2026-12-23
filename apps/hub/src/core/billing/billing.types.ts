import type { PlatformSettings } from '../lib/platform.js';
import type { Subscription } from '../lib/subscription.js';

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
  quote: Quote;
}

/** Вкладка «Подписки и тарифы» у администратора системы */
export interface PlatformBilling {
  settings: PlatformSettings;
  plans: BillingPlan[];
  prices: ModulePrice[];
}

/** Цена модуля: в месяц, и за единицу сверх включённых (ПК-зал — за компьютер) */
export interface ModulePrice {
  /** Ключ модуля или услуги (`extra.brand`) */
  module: string;
  label: string;
  price: number;
  unitPrice: number;
  includedUnits: number;
  /** Что считается единицей («компьютер»); пусто — модуль единиц не считает */
  unitLabel: string;
}

/** Строка расчёта цены */
export interface QuoteLine {
  title: string;
  /** Сколько в месяц, сум (0 — бесплатно или цена не задана) */
  amount: number;
  /** Пояснение: «15 компьютеров, из них 10 включено», «пробный период до 20.12» */
  note: string;
}

/** Сколько бизнес платит: ядро + включённые модули. Цены не заданы — total 0 и priced false */
export interface Quote {
  priced: boolean;
  lines: QuoteLine[];
  /** В месяц, сум */
  month: number;
  /** За год вперёд, сум (месяцев в цене года — из настроек платформы) */
  year: number;
  yearMonths: number;
}
