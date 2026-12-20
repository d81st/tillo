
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

export interface PlatformSettings {
  signupOpen: boolean;
  trialDays: number;
  graceDays: number;
  payContact: string;
  corePrice: number;
  yearMonths: number;
  moduleTrialDays: number;
}

/** Цена модуля: в месяц и за единицу сверх включённых (ПК-зал — за компьютер) */
export interface ModulePrice {
  module: string;
  label: string;
  price: number;
  unitPrice: number;
  includedUnits: number;
  unitLabel: string;
}

interface QuoteLine {
  title: string;
  amount: number;
  note: string;
}

/** Сколько бизнес платит: ядро + включённые модули */
export interface Quote {
  priced: boolean;
  lines: QuoteLine[];
  month: number;
  year: number;
  yearMonths: number;
}
