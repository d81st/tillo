/** Поля частей отраслей приходят в ответе как есть: ядро их не описывает, их читают части модулей */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type PartFields = Record<string, any>;

/**
 * Строки кассы (наличные или карта). У ядра — продажи, предоплата, погашения долгов и возвраты; строки отраслей
 * (сессии, салон, номера, турниры, обучение, чаевые, ПК-зал) — по имени строки модуля (CashLine.channel)
 */
export type Channel = Record<string, number | undefined> & {
  bar: number;
  /** Предоплата: гостиница до выезда и абонементы клуба */
  prepaid?: number;
  debtRepayments: number;
  refunds: number;
  totalIn: number;
  expenses: number;
  net: number;
};

/** Отчёт: поля ядра; поля частей отраслей (сессии, номера, ПК-зал, брони …) приходят как есть — их читают части модулей */
export interface Report extends PartFields {
  label: string;
  from: string;
  to: string;
  shiftId: number | null;
  kpi: PartFields & {
    revenue: number;
    grossRevenue: number;
    netProfit: number;
    profitabilityPct: number;
    cashNet: number;
    cardNet: number;
    avgCheck: number;
    /** Чеки: сессии + визиты салона + отдельные продажи бара */
    checksCount?: number;
    barMarginPct: number;
  };
  cash: Channel;
  card: Channel;
  debts: PartFields & {
    issued: number;
    issuedFromBar: number;
    issuedManual: number;
    repaid: number;
    repaidCash: number;
    repaidCard: number;
    repaidPending: number;
    repaidDisputed: number;
    writtenOff: number;
    outstandingTotal: number;
    outstandingCustomers: number;
  };
  directions: PartFields & {
    barRevenue: number;
    barSalesCount: number;
    /** Возвраты товара (уже вычтены из barRevenue) */
    returns?: number;
    returnsCount?: number;
    cogs: number;
    barMargin: number;
    discounts: number;
    expenses: number;
    revenue: number;
    netProfit: number;
  };
  expensesByCategory: Array<{ category: string; total: number; count: number }>;
  byHour: Array<{ hour: number; revenue: number; sessions: number }>;
  days: Array<PartFields & { day: string; barRevenue: number; discounts: number; totalRevenue: number }>;
  topProducts: Array<{ name: string; qty: number; qtyUnit?: number; revenue: number; cogs: number }>;
  discountReasons: Array<{ reason: string; count: number; total: number }>;
  byEmployee: Array<PartFields & { userId: number; name: string; sales: number; revenue: number; discounts: number; shortage: number; avgCheck: number }>;
  /** Прошлый такой же период (вчера, прошлая неделя…) */
  compare: null | {
    revenue: number;
    netProfit: number;
    revenueDeltaPct: number | null;
    cashNet?: number;
    cardNet?: number;
    expenses?: number;
    checks?: number;
    avgCheck?: number;
  };
  /** Несколько прошлых таких же периодов и текущий (последний) — для сравнения столбиками */
  history?: Array<{ from: string; to: string; revenue: number; netProfit: number; checks: number }> | null;
}

export interface DetailRow {
  id: number;
  at: string;
  amount: number;
  title: string;
  subtitle: string;
}
