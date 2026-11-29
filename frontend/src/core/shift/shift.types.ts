export interface Channel {
  sessions: number;
  /** Салон: оплаты визитов */
  services?: number;
  bar: number;
  /** Гостиница: доплата при выезде */
  rooms?: number;
  /** Предоплата: гостиница до выезда и абонементы клуба */
  prepaid?: number;
  /** Клуб: взносы за турниры */
  tournaments?: number;
  /** Оплата обучения (учебный центр), минус возвраты переплаты */
  tuition?: number;
  /** Кафе: чаевые официантам — в кассе, но не выручка */
  tips?: number;
  /** ПК-зал: деньги кассы приложения (только отчёты за период) */
  pcHall?: number;
  debtRepayments: number;
  refunds: number;
  totalIn: number;
  expenses: number;
  net: number;
}

export interface ShiftSummary {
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
  timeRevenue: number;
  barRevenue: number;
  /** Салон */
  servicesRevenue?: number;
  tournamentRevenue?: number;
  roomsRevenue?: number;
  visitsCount?: number;
  discounts: number;
  sessionsCount: number;
  totalMinutes: number;
  cash: Channel;
  card: Channel;
  expenses: number;
  withdrawals: number;
  deposits: number;
  movements: Array<{ id: number; kind: 'withdrawal' | 'deposit'; amount: number; comment: string; createdAt: string; user: string | null }>;
  debtsIssued: number;
  expectedCash: number;
  activeSessions: number;
  /** Отчёт смены: закрытые сессии по точкам и по тем, кто открывал время */
  byStation?: ShiftBreakdownRow[];
  byStaff?: ShiftBreakdownRow[];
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

export interface ShiftBreakdownRow {
  name: string;
  sessions: number;
  minutes: number;
  total: number;
}

export interface ShiftListRow {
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
  sessionsCount: number;
  totalMinutes: number;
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
