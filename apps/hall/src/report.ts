import type { Db } from './db.js';
import type { ShiftView } from './hall.js';

/**
 * Отчёт смены для печати. X — промежуточный: сколько сейчас, смена не закрывается, снимать можно сколько угодно.
 * Z — итоговый по сданной смене. Деньги после сдачи пишутся уже в следующую смену, поэтому повторно напечатанный Z
 * всегда тот же. Это отчёт клуба, а не фискальный чек.
 */

type Method = 'cash' | 'card' | 'other';
type Source = 'time' | 'bar' | 'balance';
export type ByMethod = Record<Method, number>;

export interface ShiftReport {
  kind: 'X' | 'Z';
  club: string;
  at: number;
  by: string;
  shift: ShiftView;
  /** За что приняли деньги через кассу: время, бар, пополнения баланса */
  sales: Record<Source, ByMethod>;
  /** Возвраты: за несыгранное время и остатки баланса, выданные деньгами */
  refunds: Record<Source, ByMethod>;
  /** Сколько раз возвращали */
  refundCount: number;
  topupCount: number;
  /** Кто сколько принял (продажи минус возвраты) */
  operators: Array<{ name: string; net: number }>;
  /** Минуты, которые кассир добавил или снял вручную */
  freeMinutes: number;
  fineMinutes: number;
  /** Выручка всех смен этой кассы от первой до этой включительно: уменьшиться без следа она не может */
  grandTotal: number;
}

const zero = (): ByMethod => ({ cash: 0, card: 0, other: 0 });
const bySource = () => ({ time: zero(), bar: zero(), balance: zero() });

export function shiftReport(db: Db, shift: ShiftView, i: { club: string; now: number; by: string }): ShiftReport {
  const sales = bySource();
  const refunds = bySource();
  const rows = db.all<{ source: Source; kind: 'sale' | 'refund'; method: Method; total: number }>(
    `SELECT CASE WHEN bar_sale_id IS NOT NULL THEN 'bar' WHEN guest_op_id IS NOT NULL THEN 'balance' ELSE 'time' END AS source,
            kind, method, SUM(amount) AS total
     FROM money WHERE shift_id = ? GROUP BY 1, 2, 3`, shift.id,
  );
  for (const r of rows) {
    if (r.kind === 'sale') sales[r.source][r.method] = r.total;
    else refunds[r.source][r.method] = 0 - r.total;
  }
  const one = <T extends Record<string, number>>(sql: string, ...args: Array<number | string>) => db.get<T>(sql, ...args);
  const minutes = (kind: string) =>
    Math.abs(one<{ n: number }>(`SELECT COALESCE(SUM(json_extract(data, '$.minutes')), 0) AS n FROM events WHERE kind = ? AND at >= ? AND at <= ?`, kind, shift.openedAt, shift.closedAt ?? i.now)?.n ?? 0);
  return {
    kind: shift.status === 'open' ? 'X' : 'Z',
    club: i.club,
    at: i.now,
    by: i.by,
    shift,
    sales,
    refunds,
    // Возврат наличными и картой сразу — один возврат: обе записи сделаны в один момент по одной сессии
    refundCount: one<{ n: number }>(`SELECT COUNT(*) AS n FROM (SELECT DISTINCT at, session_id, guest_op_id FROM money WHERE shift_id = ? AND kind = 'refund')`, shift.id)?.n ?? 0,
    topupCount: one<{ n: number }>(`SELECT COUNT(*) AS n FROM guest_ops WHERE shift_id = ? AND kind = 'topup'`, shift.id)?.n ?? 0,
    operators: db.all<{ name: string; net: number }>('SELECT operator AS name, SUM(amount) AS net FROM money WHERE shift_id = ? GROUP BY operator ORDER BY net DESC, operator', shift.id),
    freeMinutes: minutes('session.free'),
    fineMinutes: minutes('session.fine'),
    grandTotal: one<{ n: number }>('SELECT COALESCE(SUM(amount), 0) AS n FROM money WHERE shift_id <= ?', shift.id)?.n ?? 0,
  };
}
