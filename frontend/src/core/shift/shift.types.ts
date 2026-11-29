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

/** Смена: поля ядра; поля отраслей (сессии, время, номера …) — как есть, их читают части модулей */
export interface ShiftSummary extends PartFields {
  id: number;
  status: 'open' | 'closed' | 'confirmed';
  openedAt: string | null;
  openedBy: string | null;
  closedAt: string | null;
  closedBy: string | null;
  confirmedAt: string | null;
  confirmedBy: string | null;
  note: string;
  /** Записка следующей смене (пишется при сдаче) */
  handoverNote: string;
  /** Отмеченные пункты чек-листов открытия и закрытия */
  checklist: { open: string[]; close: string[] };
  cashStart: number;
  cashActual: number | null;
  discrepancy: number | null;
  revenue: number;
  barRevenue: number;
  discounts: number;
  cash: Channel;
  card: Channel;
  expenses: number;
  withdrawals: number;
  deposits: number;
  movements: Array<{ id: number; kind: 'withdrawal' | 'deposit'; amount: number; comment: string; createdAt: string; user: string | null }>;
  debtsIssued: number;
  expectedCash: number;
  /** Ревизия бара при сдаче: ждали / по факту; недостача в деньгах (минус — излишек) */
  barRevision?: BarRevisionRow[] | null;
  barShortage?: number | null;
  /** Открытая смена: что сейчас должно быть на баре */
  barExpected?: Array<{ productId: number; name: string; price: number; expected: number; byWeight?: boolean }>;
}

export interface BarRevisionRow {
  productId: number;
  name: string;
  price: number;
  expected: number;
  actual: number;
  /** На вес: expected и actual — граммы */
  byWeight?: boolean;
}

export interface ShiftListRow extends PartFields {
  id: number;
  status: 'open' | 'closed' | 'confirmed';
  openedAt: string | null;
  closedAt: string | null;
  openedBy: string | null;
  closedBy: string | null;
  openedById: number | null;
  closedById: number | null;
  confirmedBy: string | null;
  confirmedAt: string | null;
  cashStart: number;
  cashExpected: number;
  cardExpected: number;
  cashActual: number | null;
  discrepancy: number | null;
  revenue: number | null;
  expenses: number | null;
  note: string;
  handoverNote: string;
  /** Отмеченные пункты чек-листов открытия и закрытия */
  checklist: { open: string[]; close: string[] };
  barRevision: BarRevisionRow[] | null;
  barShortage: number | null;
}

/** Что нужно знать, принимая смену: записка прошлой смены и чек-листы клуба */
export interface Handover {
  note: { shiftId: number; text: string; by: string | null; closedAt: string } | null;
  checklistOpen: string[];
  checklistClose: string[];
}
