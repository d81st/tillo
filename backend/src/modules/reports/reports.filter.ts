/**
 * Единый расчёт денег для всех экранов (шапка, пульт, смена, отчёты).
 *
 * Выручка (начисление): закрытые сессии (время + бар на столе − скидка) + отдельные продажи бара.
 * Каналы (касса): только журнал payments — наличные и карта раздельно, включая погашения долгов.
 * Расходы: таблица expenses с методом оплаты.
 *
 * Фильтр — либо интервал времени [from, to), либо конкретная смена (по shift_id).
 */
export type ReportFilter =
  | { kind: 'range'; from: Date; to: Date }
  | { kind: 'shift'; shiftId: number; from: Date; to: Date };

interface Where {
  params: unknown[];
  sessions: string; // по se
  sales: string; // по s (+ se для сессионных продаж)
  payments: string; // по p
  expenses: string; // по e
  visits: string; // по v (салон)
  stays: string; // по st (гостиница)
  debts: string; // по d
  writeoffs: string; // по d
  returns: string; // по r (возвраты товара)
}

export function where(f: ReportFilter): Where {
  if (f.kind === 'shift') {
    return {
      params: [f.shiftId, f.from, f.to],
      sessions: `se.status = 'closed' AND se.shift_id = $1`,
      sales: `COALESCE(se.shift_id, s.shift_id) = $1`,
      payments: `p.shift_id = $1`,
      expenses: `e.shift_id = $1`,
      visits: `v.status = 'done' AND v.shift_id = $1`,
      stays: `st.status = 'checked_out' AND st.shift_id = $1`,
      debts: `d.shift_id = $1`,
      writeoffs: `d.written_off_at >= $1 AND d.written_off_at < $2`,
      returns: `r.shift_id = $1`,
    };
  }
  return {
    params: [f.from, f.to],
    sessions: `se.status = 'closed' AND se.ended_at >= $1 AND se.ended_at < $2`,
    sales: `COALESCE(se.ended_at, s.created_at) >= $1 AND COALESCE(se.ended_at, s.created_at) < $2`,
    payments: `p.created_at >= $1 AND p.created_at < $2`,
    expenses: `e.created_at >= $1 AND e.created_at < $2`,
    visits: `v.status = 'done' AND v.finished_at >= $1 AND v.finished_at < $2`,
    stays: `st.status = 'checked_out' AND st.checked_out_at >= $1 AND st.checked_out_at < $2`,
    debts: `d.created_at >= $1 AND d.created_at < $2`,
    writeoffs: `d.written_off_at >= $1 AND d.written_off_at < $2`,
    returns: `r.created_at >= $1 AND r.created_at < $2`,
  };
}

/** Продажи бара, которые уже «деньги»: оплачены сразу или закрыты вместе с сессией */
export const SETTLED_SALES = `s.deleted_at IS NULL AND s.payment_method IS NOT NULL`;

export interface Channel {
  sessions: number;
  /** Салон: оплаты визитов (услуги и товары в чеке визита) */
  services: number;
  bar: number;
  /** Гостиница: доплата при выезде (платёж привязан к чеку) */
  rooms: number;
  /** Предоплата: гостиница до выезда и абонементы клуба, отдельной строкой */
  prepaid: number;
  /** Клуб: взносы за участие в турнирах */
  tournaments: number;
  /** Оплата обучения (учебный центр), минус возвраты переплаты */
  tuition: number;
  /** Кафе: чаевые официантам — в кассе, но не выручка (выдаются из кассы изъятием) */
  tips: number;
  /** ПК-зал: деньги, принятые кассой приложения ПК-зала (в смену сайта не входят) */
  pcHall: number;
  debtRepayments: number;
  refunds: number;
  totalIn: number;
  expenses: number;
  net: number;
}

export interface CoreNumbers {
  sessionsCount: number;
  totalMinutes: number;
  timeRevenue: number;
  barRevenue: number;
  /** Салон: оплаченные визиты и выручка за услуги (товары визита — в barRevenue) */
  visitsCount: number;
  servicesRevenue: number;
  staysCount: number;
  roomsRevenue: number;
  /** Клуб: взносы за турниры (за вычетом возвратов) */
  tournamentRevenue: number;
  tuitionRevenue: number;
  /** ПК-зал: сессии из приложения на компьютерах зала (только отчёты за период — у приложения свои смены) */
  pcSessionsCount: number;
  pcMinutes: number;
  pcRevenue: number;
  barSalesCount: number;
  standaloneSalesCount: number;
  /** Возвраты товара за период (уже вычтены из barRevenue); returnsCount — сколько возвратов */
  returns: number;
  returnsCount: number;
  discounts: number;
  grossRevenue: number;
  revenue: number;
  cogs: number;
  expenses: number;
  netProfit: number;
  profitabilityPct: number;
  cash: Channel;
  card: Channel;
}

export function emptyChannel(): Channel {
  return { sessions: 0, services: 0, bar: 0, rooms: 0, prepaid: 0, tournaments: 0, tuition: 0, tips: 0, pcHall: 0, debtRepayments: 0, refunds: 0, totalIn: 0, expenses: 0, net: 0 };
}
