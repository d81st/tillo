import type { CashChannel } from '@hub/kit';

/**
 * Данные «Смены» — одно описание на сервер и экран (учебник, глава 9): без библиотек, экран импортирует отсюда.
 * Даты — Date (серверные функции передают их датами). Строки кассы — тип ядра (CashChannel из набора модуля:
 * у ядра — продажи, долги, возвраты, у отраслей — свои строки по имени).
 */

/** Поля частей отраслей приходят в ответе как есть: ядро их не описывает, их читают части модулей */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PartFields = Record<string, any>;

/** Смена: поля ядра; поля отраслей (сессии, время, номера …) — как есть, их читают части модулей */
export interface ShiftSummary extends PartFields {
  id: number;
  status: 'open' | 'closed' | 'confirmed';
  openedAt: Date | null;
  openedBy: string | null;
  closedAt: Date | null;
  closedBy: string | null;
  confirmedAt: Date | null;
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
  cash: CashChannel;
  card: CashChannel;
  expenses: number;
  withdrawals: number;
  deposits: number;
  movements: Array<{ id: number; kind: 'withdrawal' | 'deposit'; amount: number; comment: string; createdAt: Date; user: string | null }>;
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
  openedAt: Date | null;
  closedAt: Date | null;
  openedBy: string | null;
  closedBy: string | null;
  openedById: number | null;
  closedById: number | null;
  /** Сколько наличных оставила прошлая смена (null — первая) */
  cashLeft: number | null;
  confirmedBy: string | null;
  confirmedAt: Date | null;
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
  note: { shiftId: number; text: string; by: string | null; closedAt: Date | null } | null;
  /** Наличные, которые оставила прошлая смена; null — смен ещё не было или открывает не этот сотрудник */
  cashLeft: number | null;
  checklistOpen: string[];
  checklistClose: string[];
}

/** Сданная смена, которую пора проверить: недостача в кассе — минус в discrepancy, в товаре — плюс в barShortage */
export interface WaitingShift {
  id: number;
  closedAt: Date;
  closedBy: string | null;
  discrepancy: number;
  barShortage: number;
}
