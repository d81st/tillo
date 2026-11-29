/**
 * Единый расчёт денег для всех экранов (шапка, пульт, смена, отчёты).
 *
 * Выручка (начисление): части отраслей (время клуба, услуги салона, номера …) + продажи бара − возвраты − скидки.
 * Каналы (касса): только журнал payments — наличные и карта раздельно, включая погашения долгов.
 * Расходы: таблица expenses с методом оплаты.
 *
 * Фильтр — либо интервал времени [from, to), либо конкретная смена (по shift_id).
 */
export type ReportFilter =
  | { kind: 'range'; from: Date; to: Date }
  | { kind: 'shift'; shiftId: number; from: Date; to: Date };

export interface Where {
  params: unknown[];
  /** Продажи бара по s. Продажа на столе клуба считается при закрытии сессии (se) — до шага 4 плана */
  sales: string;
  payments: string; // по p
  expenses: string; // по e
  debts: string; // по d
  writeoffs: string; // по d
  returns: string; // по r (возвраты товара)
}

export function where(f: ReportFilter): Where {
  if (f.kind === 'shift') {
    return {
      params: [f.shiftId, f.from, f.to],
      sales: `COALESCE(se.shift_id, s.shift_id) = $1`,
      payments: `p.shift_id = $1`,
      expenses: `e.shift_id = $1`,
      debts: `d.shift_id = $1`,
      writeoffs: `d.written_off_at >= $1 AND d.written_off_at < $2`,
      returns: `r.shift_id = $1`,
    };
  }
  return {
    params: [f.from, f.to],
    sales: `COALESCE(se.ended_at, s.created_at) >= $1 AND COALESCE(se.ended_at, s.created_at) < $2`,
    payments: `p.created_at >= $1 AND p.created_at < $2`,
    expenses: `e.created_at >= $1 AND e.created_at < $2`,
    debts: `d.created_at >= $1 AND d.created_at < $2`,
    writeoffs: `d.written_off_at >= $1 AND d.written_off_at < $2`,
    returns: `r.created_at >= $1 AND r.created_at < $2`,
  };
}

/** Параметры фильтра для условий periodCond: смена — [$1], период — [$1, $2] */
export function periodParams(f: ReportFilter): unknown[] {
  return f.kind === 'shift' ? [f.shiftId] : [f.from, f.to];
}

/**
 * Условие периода для таблицы модуля: в смену — по её колонке смены, за период — по времени события.
 * done — что считается завершённым (закрытая сессия, оплаченный визит).
 */
export function periodCond(f: ReportFilter, c: { done?: string; shift: string; at: string }): string {
  const cond = f.kind === 'shift' ? `${c.shift} = $1` : `${c.at} >= $1 AND ${c.at} < $2`;
  return c.done ? `${c.done} AND ${cond}` : cond;
}

/** Продажи бара, которые уже «деньги»: оплачены сразу или закрыты вместе с сессией */
export const SETTLED_SALES = `s.deleted_at IS NULL AND s.payment_method IS NOT NULL`;

/** Касса одного канала: строки ядра + строки отраслей (sessions, rooms, prepaid …) по их оплатам */
export type Channel = Record<string, number> & {
  bar: number;
  debtRepayments: number;
  refunds: number;
  totalIn: number;
  expenses: number;
  net: number;
};

export interface CoreNumbers {
  barRevenue: number;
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
  /** Чеки: отдельные продажи бара + чеки отраслей (сессии, визиты, проживания) */
  checksCount: number;
  /** Поля частей отраслей (sessionsCount, roomsRevenue, pcRevenue …) — в ответ как есть */
  parts: Record<string, number>;
  cash: Channel;
  card: Channel;
}

/** Строки ядра в кассе; строки отраслей добавляет reports.core по подключённым частям */
export const CORE_CHANNELS = ['bar', 'debtRepayments', 'refunds'] as const;

export function emptyChannel(extra: readonly string[] = []): Channel {
  const ch: Record<string, number> = {};
  for (const k of [...extra, ...CORE_CHANNELS, 'totalIn', 'expenses', 'net']) ch[k] = 0;
  return ch as Channel;
}
