export type IntegrationKind = 'online' | 'fiscal';
export type OnlineProviderId = 'test' | 'click' | 'payme' | 'uzum';
export type FiscalProviderId = 'test' | 'ofd';

/** Поле подключения: что владелец вводит из кабинета провайдера */
export interface ProviderField {
  key: string;
  label: string;
  /** Ключ: хранится зашифрованным и никогда не отдаётся обратно */
  secret: boolean;
  required: boolean;
  hint?: string;
  placeholder?: string;
  /** Поле для проверки (имитация сбоя): на сайте — в свёрнутом блоке «Для проверки» */
  check?: boolean;
}

export interface ProviderInfo {
  id: string;
  title: string;
  /** false — заготовка: ключи можно сохранить заранее, включить нельзя */
  ready: boolean;
  test: boolean;
  note: string;
  fields: ProviderField[];
}

export interface IntegrationView {
  provider: string;
  isActive: boolean;
  settings: Record<string, string>;
  /** Какие ключи уже сохранены (сами значения не отдаём) */
  secretsSet: Record<string, boolean>;
  /** Адрес уведомлений для кабинета провайдера */
  hookUrl: string;
  updatedAt: string;
  /** Тестовая онлайн-оплата: до какого времени работает (потом выключается сама) */
  testUntil: string | null;
}

export interface IntegrationsView {
  secretsReady: boolean;
  providers: { online: ProviderInfo[]; fiscal: ProviderInfo[] };
  online: IntegrationView | null;
  fiscal: IntegrationView | null;
}

export type OnlineStatus = 'pending' | 'paid' | 'failed' | 'cancelled' | 'expired';

export interface OnlinePaymentView {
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
  /** Проведена в расчёте (оплата в смене) */
  used: boolean;
  /** Оплата, в которой её провели, потом аннулирована (чек удалён) — деньги гостю надо вернуть */
  voided: boolean;
  createdBy: string;
}

export interface FiscalReceiptView {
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
