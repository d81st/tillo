export type OnlineStatus = 'pending' | 'paid' | 'failed' | 'cancelled' | 'expired';

export interface OnlineConfig {
  on: boolean;
  provider: string;
  title: string;
  test: boolean;
}

export interface OnlinePayment {
  id: number;
  provider: string;
  test: boolean;
  status: OnlineStatus;
  amount: number;
  description: string;
  payUrl: string;
  createdAt: string;
  expiresAt: string | null;
  paidAt: string | null;
  used: boolean;
  voided: boolean;
  createdBy: string;
}

export interface ProviderField {
  key: string;
  label: string;
  secret: boolean;
  required: boolean;
  hint?: string;
  placeholder?: string;
  /** Поле для проверки — в свёрнутом блоке «Для проверки» */
  check?: boolean;
}

export interface ProviderInfo {
  id: string;
  title: string;
  ready: boolean;
  test: boolean;
  note: string;
  fields: ProviderField[];
}

export interface IntegrationView {
  provider: string;
  isActive: boolean;
  settings: Record<string, string>;
  secretsSet: Record<string, boolean>;
  hookUrl: string;
  updatedAt: string;
  /** Тестовая онлайн-оплата работает сутки после сохранения — до этого времени */
  testUntil: string | null;
}

export interface IntegrationsView {
  secretsReady: boolean;
  providers: { online: ProviderInfo[]; fiscal: ProviderInfo[] };
  online: IntegrationView | null;
  fiscal: IntegrationView | null;
}

export interface FiscalReceipt {
  id: number;
  kind: 'sale' | 'refund';
  status: 'pending' | 'sent' | 'done' | 'failed' | 'cancelled';
  provider: string;
  source: string;
  title: string;
  total: number;
  cash: number;
  cashless: number;
  saleId: number | null;
  /** За что чек: дело отрасли (сессия клуба, визит салона …) */
  ref: { type: string; id: number } | null;
  attempts: number;
  nextTryAt: string | null;
  fiscalSign: string;
  receiptUrl: string;
  receiptNo: string;
  error: string;
  createdAt: string;
  doneAt: string | null;
}

export interface FiscalSummary {
  pending: number;
  failed: number;
  doneToday: number;
}
