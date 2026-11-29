import type { BookingStats } from '../../industries/club/bookings';
import type { Channel } from '../shift';

export interface Report {
  label: string;
  from: string;
  to: string;
  shiftId: number | null;
  kpi: {
    revenue: number;
    grossRevenue: number;
    netProfit: number;
    profitabilityPct: number;
    cashNet: number;
    cardNet: number;
    sessionsCount: number;
    totalMinutes: number;
    avgCheck: number;
    /** Чеки: сессии + визиты салона + отдельные продажи бара */
    checksCount?: number;
    avgSessionMinutes: number;
    occupancyPct: number;
    barMarginPct: number;
  };
  cash: Channel;
  card: Channel;
  debts: {
    issued: number;
    issuedFromSessions: number;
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
  directions: {
    byZone: Array<{ zone: string; sessionsCount: number; totalMinutes: number; revenue: number }>;
    timeRevenue: number;
    barRevenue: number;
    barSalesCount: number;
    /** Возвраты товара (уже вычтены из barRevenue) */
    returns?: number;
    returnsCount?: number;
    servicesRevenue?: number;
    tournamentRevenue?: number;
    /** Учебный центр: оплаты обучения за период */
    tuitionRevenue?: number;
    /** ПК-зал: сессии из приложения на компьютерах зала */
    pcRevenue?: number;
    pcSessionsCount?: number;
    pcMinutes?: number;
    visitsCount?: number;
    roomsRevenue?: number;
    staysCount?: number;
    cogs: number;
    barMargin: number;
    discounts: number;
    expenses: number;
    revenue: number;
    netProfit: number;
  };
  expensesByCategory: Array<{ category: string; total: number; count: number }>;
  byStation: Array<{ stationId: number; name: string; zone: string; sessionsCount: number; totalMinutes: number; revenue: number }>;
  byHour: Array<{ hour: number; revenue: number; sessions: number }>;
  days: Array<{ day: string; sessionsCount: number; totalMinutes: number; revenue: number; barRevenue: number; discounts: number; totalRevenue: number }>;
  topProducts: Array<{ name: string; qty: number; qtyUnit?: number; revenue: number; cogs: number }>;
  discountReasons: Array<{ reason: string; count: number; total: number }>;
  byEmployee: Array<{ userId: number; name: string; sessions: number; sales: number; revenue: number; discounts: number; shortage: number; avgCheck: number }>;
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
  /** Брони за период (если модуль включён) */
  bookings: BookingStats | null;
}

export interface DetailRow {
  id: number;
  at: string;
  amount: number;
  title: string;
  subtitle: string;
}
