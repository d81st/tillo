import { dueCustomersCount } from '../lib/credit.js';
import { num } from '../lib/db.js';
import { writesOf } from '../live/index.js';
import { pool, query } from '../../db/pool.js';
import { coreNumbers, outstandingDebts } from './reports.core.js';
import { shiftFilter } from './reports.shift.js';
import { reportParts } from './reports.parts.js';

/**
 * Деньги шапки. Полный пересчёт — только если с прошлого раза изменились оплаты,
 * их отмена или утверждение, расходы, движения кассы, долги, возвраты — или отметки частей отраслей
 * (закрытые сессии, выезд из номера, оплаченный визит). Иначе отдаём уже посчитанное.
 * Занятость зала и сигнал «время вышло» сюда не входят: их считают отдельно.
 */

export interface HeaderShift {
  id: number;
  opened_at: Date | null;
  cash_start: string;
}

export interface HeaderMoney {
  /** Сегодня: итоги ядра + поля, которые части отраслей выносят в шапку (сессии клуба) */
  today: ({ revenue: number; expenses: number; netProfit: number } & Record<string, number>) | null;
  shiftMoney: { revenue: number; expectedCash: number; cashIn: number; cardIn: number; expenses: number } | null;
  debts: { total: number; customers: number; dueCount: number; unapprovedCount: number; unapprovedTotal: number };
}

const EMPTY_DEBTS: HeaderMoney['debts'] = { total: 0, customers: 0, dueCount: 0, unapprovedCount: 0, unapprovedTotal: 0 };

const cache = new Map<number, { key: string; money: HeaderMoney }>();

/**
 * Оплату отменили у дела, за которое сейчас не было платежей (предоплата, абонемент): по отметкам ниже этого не видно —
 * цифры шапки пересчитать. Звать после транзакции.
 */
export function forgetHeaderMoney(businessId: number | null): void {
  if (businessId !== null) cache.delete(businessId);
}

async function moneyStamp(): Promise<string> {
  const { rows } = await query<{ stamp: string }>(
    `SELECT CONCAT_WS('|',
        (SELECT COALESCE(MAX(id), 0) FROM payments),
        (SELECT COALESCE(MAX(EXTRACT(EPOCH FROM voided_at))::bigint, 0) FROM payments),
        (SELECT COALESCE(MAX(EXTRACT(EPOCH FROM reviewed_at))::bigint, 0) FROM payments),
        (SELECT COALESCE(MAX(EXTRACT(EPOCH FROM created_at))::bigint, 0) FROM expenses),
        (SELECT COALESCE(MAX(EXTRACT(EPOCH FROM deleted_at))::bigint, 0) FROM expenses),
        (SELECT COALESCE(MAX(id), 0) FROM cash_movements),
        (SELECT COALESCE(MAX(id), 0) FROM debts),
        (SELECT COALESCE(MAX(EXTRACT(EPOCH FROM voided_at))::bigint, 0) FROM debts),
        (SELECT COALESCE(MAX(EXTRACT(EPOCH FROM written_off_at))::bigint, 0) FROM debts),
        (SELECT COALESCE(MAX(id), 0) FROM sale_returns)
        ${reportParts().flatMap((p) => p.stamps ?? []).map((x) => `, ${x}`).join('')}
      ) AS stamp`,
  );
  return rows[0]?.stamp ?? '';
}

async function compute(day: { from: Date; to: Date }, canSeeMoney: boolean, debtsOn: boolean, shift: HeaderShift | null): Promise<HeaderMoney> {
  const [todayNums, shiftCore, moves, debts, dueCount, review] = await Promise.all([
    canSeeMoney ? coreNumbers(pool, { kind: 'range', ...day }) : Promise.resolve(null),
    shift ? coreNumbers(pool, shiftFilter({ id: shift.id, opened_at: shift.opened_at, closed_at: null })) : Promise.resolve(null),
    shift
      ? query<{ withdrawals: string; deposits: string }>(
          `SELECT COALESCE(SUM(amount) FILTER (WHERE kind = 'withdrawal'), 0)::bigint AS withdrawals,
                  COALESCE(SUM(amount) FILTER (WHERE kind = 'deposit'), 0)::bigint AS deposits
           FROM cash_movements WHERE shift_id = $1`,
          [shift.id],
        )
      : Promise.resolve(null),
    debtsOn ? outstandingDebts(pool) : Promise.resolve(null),
    debtsOn ? dueCustomersCount(pool) : Promise.resolve(0),
    debtsOn
      ? query<{ n: number; total: string }>(
          `SELECT COUNT(*)::int AS n, COALESCE(SUM(amount), 0)::bigint AS total FROM payments
           WHERE source = 'debt' AND voided_at IS NULL AND review_status IN ('pending', 'disputed')`,
        )
      : Promise.resolve(null),
  ]);
  const cashStart = shift ? num(shift.cash_start) : 0;
  const withdrawals = moves ? num(moves.rows[0].withdrawals) : 0;
  const deposits = moves ? num(moves.rows[0].deposits) : 0;
  return {
    today: todayNums
      ? {
          revenue: todayNums.revenue,
          expenses: todayNums.expenses,
          netProfit: todayNums.netProfit,
          ...Object.fromEntries(reportParts().flatMap((p) => p.headline ?? []).map((k) => [k, todayNums.parts[k] ?? 0])),
        }
      : null,
    shiftMoney: shiftCore
      ? {
          revenue: shiftCore.revenue,
          expectedCash: cashStart + shiftCore.cash.totalIn - shiftCore.cash.expenses - withdrawals + deposits,
          cashIn: shiftCore.cash.totalIn,
          cardIn: shiftCore.card.totalIn,
          expenses: shiftCore.expenses,
        }
      : null,
    debts: debts
      ? {
          total: debts.total,
          customers: debts.customers,
          dueCount,
          unapprovedCount: review?.rows[0].n ?? 0,
          unapprovedTotal: Number(review?.rows[0].total ?? 0),
        }
      : EMPTY_DEBTS,
  };
}

export async function headerMoney(opts: {
  businessId: number | null;
  day: string;
  range: { from: Date; to: Date };
  canSeeMoney: boolean;
  debtsOn: boolean;
  shift: HeaderShift | null;
}): Promise<HeaderMoney> {
  if (!opts.canSeeMoney && !opts.debtsOn && !opts.shift) {
    return { today: null, shiftMoney: null, debts: EMPTY_DEBTS };
  }
  const stamp = await moneyStamp();
  const key = [opts.day, opts.shift?.id ?? 0, opts.shift?.cash_start ?? '', stamp, writesOf(opts.businessId), opts.canSeeMoney ? 1 : 0, opts.debtsOn ? 1 : 0].join(':');
  if (opts.businessId != null) {
    const hit = cache.get(opts.businessId);
    if (hit?.key === key) return hit.money;
  }
  const money = await compute(opts.range, opts.canSeeMoney, opts.debtsOn, opts.shift);
  if (opts.businessId != null) {
    cache.delete(opts.businessId);
    cache.set(opts.businessId, { key, money });
    if (cache.size > 200) cache.delete(cache.keys().next().value!);
  }
  return money;
}
