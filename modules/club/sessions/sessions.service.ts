import { type Db, num, numOrNull } from '@hub/kit';
import type { ActiveSession } from '../stations/stations.types.js';
import type { BarSale, BarSaleItem, SessionPayMethod, SessionRow } from './sessions.types.js';
import { billableSeconds, calcEarlyCharge, calcMinutes, calcTimeCharge, type SessionMode } from './sessions.billing.js';

/** Долг идущей сессии — по самим долгам: пока играют, его могли исправить или вернуть. У закрытой — каким был при закрытии */
const LIVE_DEBT = `(CASE WHEN se.status = 'active'
    THEN (SELECT COALESCE(SUM(d.amount), 0) FROM debts d WHERE d.ref_type = 'session' AND d.ref_id = se.id AND d.voided_at IS NULL)
    ELSE se.debt_amount END)`;

/** Колонки активной/закрытой сессии для построения ответа */
export const SESSION_COLS = `
  se.id, se.station_id, se.status, se.started_at, se.ended_at, se.hourly_rate, se.minutes,
  se.amount, se.amount_final, se.payment_method, se.note, se.players_count, se.rate_kind,
  se.opened_by, se.closed_by, se.shift_id, se.mode, se.planned_minutes, se.fixed_amount,
  se.package_id, se.paused_at, se.paused_seconds, se.customer_id, se.customer_name,
  se.discount_amount, se.discount_reason, se.bar_amount, se.total_due, ${LIVE_DEBT} AS debt_amount,
  se.late_minutes, se.late_reason, se.extended_minutes, se.extended_amount`;

export interface SessionRowDb {
  id: number;
  station_id: number;
  status: string;
  started_at: Date;
  ended_at: Date | null;
  hourly_rate: number;
  minutes: number | null;
  amount: number | null;
  amount_final: number | null;
  payment_method: string | null;
  note: string;
  players_count: number | null;
  rate_kind: 'standard' | 'group';
  opened_by: number;
  closed_by: number | null;
  shift_id: number | null;
  mode: SessionMode;
  planned_minutes: number | null;
  fixed_amount: number | null;
  package_id: number | null;
  paused_at: Date | null;
  paused_seconds: number;
  customer_id: number | null;
  customer_name: string;
  discount_amount: string;
  discount_reason: string;
  bar_amount: string | null;
  total_due: string | null;
  debt_amount: string;
  /** Старт с опозданием: на сколько минут «задним числом» и почему */
  late_minutes: number;
  late_reason: string;
  /** Сколько минут и денег добавлено продлениями (их можно убрать) */
  extended_minutes: number;
  extended_amount: number;
}

export interface LiveNumbers {
  minutes: number;
  /** Досрочно: сыгранное по тарифу, не дороже купленного блока; null — без лимита или время вышло */
  earlyAmount: number | null;
  billableSeconds: number;
  timeAmount: number;
  remainingSeconds: number | null;
  timeUp: boolean;
}

/** Живые цифры активной сессии на момент now — те же формулы, что при закрытии */
export function liveNumbers(
  row: Pick<SessionRowDb, 'started_at' | 'paused_seconds' | 'paused_at' | 'mode' | 'hourly_rate' | 'planned_minutes' | 'fixed_amount'>,
  now: Date,
): LiveNumbers {
  const started = new Date(row.started_at);
  const pausedAt = row.paused_at ? new Date(row.paused_at) : null;
  const minutes = calcMinutes(started, now, row.paused_seconds, pausedAt);
  const secs = billableSeconds(started, now, row.paused_seconds, pausedAt);
  const timeAmount = calcTimeCharge({
    mode: row.mode,
    minutes,
    hourlyRate: row.hourly_rate,
    plannedMinutes: row.planned_minutes,
    fixedAmount: row.fixed_amount,
  });
  const remainingSeconds = row.planned_minutes !== null ? row.planned_minutes * 60 - secs : null;
  return {
    minutes,
    earlyAmount: calcEarlyCharge({ mode: row.mode, minutes, hourlyRate: row.hourly_rate, plannedMinutes: row.planned_minutes, fixedAmount: row.fixed_amount }),
    billableSeconds: secs,
    timeAmount,
    remainingSeconds,
    timeUp: remainingSeconds !== null && remainingSeconds <= 0,
  };
}

/** Сумма бара, висящего на сессии: только sales.total, без JOIN с позициями (иначе сумма размножается) */
export async function sessionBarTotal(db: Db, sessionId: number): Promise<number> {
  const { rows } = await db.query<{ total: string }>(
    `SELECT COALESCE(SUM(total), 0)::bigint AS total
     FROM sales
     WHERE ref_type = 'session' AND ref_id = $1 AND payment_method IS NULL AND deleted_at IS NULL`,
    [sessionId],
  );
  return num(rows[0]?.total);
}

/** Чеки бара на сессии с позициями — позиции агрегируются внутри своего чека */
export async function sessionBarSales(db: Db, sessionId: number): Promise<BarSale[]> {
  const { rows } = await db.query(
    `SELECT s.id, s.created_at, s.total, s.created_by,
            COALESCE(json_agg(json_build_object('name', si.product_name, 'qty', si.qty,
                     'unitPrice', si.unit_price, 'amount', si.amount, 'qtyUnit', si.qty_unit) ORDER BY si.id)
                     FILTER (WHERE si.id IS NOT NULL), '[]') AS items
     FROM sales s
     LEFT JOIN sale_items si ON si.sale_id = s.id
     WHERE s.ref_type = 'session' AND s.ref_id = $1 AND s.payment_method IS NULL AND s.deleted_at IS NULL
     GROUP BY s.id
     ORDER BY s.created_at`,
    [sessionId],
  );
  return rows.map((r) => ({
    id: r.id as number,
    createdAt: (r.created_at as Date).toISOString(),
    total: num(r.total),
    createdBy: r.created_by as number,
    items: r.items as BarSaleItem[],
  }));
}

/** Уже внесено по сессии (предоплата минус возвраты) */
export async function sessionPaid(db: Db, sessionId: number): Promise<number> {
  const { rows } = await db.query<{ total: string }>(
    `SELECT COALESCE(SUM(amount), 0)::bigint AS total FROM payments
     WHERE ref_type = 'session' AND ref_id = $1 AND voided_at IS NULL`,
    [sessionId],
  );
  return num(rows[0]?.total);
}

export interface ActiveSessionExtra {
  station_name?: string;
  station_zone?: string;
  opened_by_name?: string | null;
  package_name?: string | null;
  customer_display?: string | null;
  customer_phone?: string | null;
  customer_discount_pct?: number | null;
  bar_total: number;
  paid_total: number;
}

/** JSON активной сессии для фронта */
export function activeSessionView(row: SessionRowDb, extra: ActiveSessionExtra, now: Date): ActiveSession {
  const live = liveNumbers(row, now);
  const barAmount = extra.bar_total;
  const totalAmount = live.timeAmount + barAmount;
  const debtAmount = num(row.debt_amount);
  return {
    id: row.id,
    stationId: row.station_id,
    stationName: extra.station_name,
    stationZone: extra.station_zone,
    // Время — строкой ISO, как в сводке пульта: экран дотикивает таймеры от неё
    startedAt: row.started_at.toISOString(),
    hourlyRate: row.hourly_rate,
    playersCount: row.players_count,
    rateKind: row.rate_kind,
    openedBy: extra.opened_by_name ?? null,
    mode: row.mode,
    plannedMinutes: row.planned_minutes,
    fixedAmount: row.fixed_amount,
    packageName: extra.package_name ?? null,
    pausedAt: row.paused_at?.toISOString() ?? null,
    pausedSeconds: row.paused_seconds,
    customerId: row.customer_id,
    customerName: extra.customer_display || row.customer_name || null,
    customerPhone: extra.customer_phone ?? null,
    customerDiscountPct: extra.customer_discount_pct ?? 0,
    note: row.note,
    lateMinutes: row.late_minutes ?? 0,
    lateReason: row.late_reason ?? '',
    extendedMinutes: row.extended_minutes ?? 0,
    // Сумма за время при досрочном завершении (по факту, не дороже купленного); null — не применимо
    earlyAmount: live.earlyAmount,
    // Живые цифры на момент ответа (фронт дотикивает их локально теми же формулами)
    minutes: live.minutes,
    timeAmount: live.timeAmount,
    barAmount,
    totalAmount,
    paidAmount: extra.paid_total,
    debtAmount,
    remainingToPay: Math.max(0, totalAmount - extra.paid_total - debtAmount),
    remainingSeconds: live.remainingSeconds,
    timeUp: live.timeUp,
  };
}

/** Закрытая или отменённая сессия для истории: время строкой ISO, деньги числом */
export function sessionHistoryView(r: Record<string, unknown>): SessionRow {
  const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : null);
  return {
    id: r.id as number,
    stationId: r.station_id as number,
    stationName: r.station_name as string,
    stationZone: r.station_zone as string,
    status: r.status as SessionRow['status'],
    startedAt: iso(r.started_at)!,
    endedAt: iso(r.ended_at),
    hourlyRate: r.hourly_rate as number,
    minutes: r.minutes as number | null,
    amount: numOrNull(r.amount),
    amountFinal: numOrNull(r.amount_final),
    barAmount: numOrNull(r.bar_amount) ?? 0,
    discountAmount: num(r.discount_amount),
    discountReason: r.discount_reason as string,
    totalDue: numOrNull(r.total_due) ?? numOrNull(r.amount_final),
    debtAmount: num(r.debt_amount),
    paymentMethod: r.payment_method as SessionPayMethod | null,
    note: r.note as string,
    playersCount: r.players_count as number | null,
    rateKind: r.rate_kind as SessionRow['rateKind'],
    mode: r.mode as SessionMode,
    plannedMinutes: r.planned_minutes as number | null,
    pausedSeconds: r.paused_seconds as number,
    lateMinutes: Number(r.late_minutes ?? 0),
    lateReason: (r.late_reason as string) ?? '',
    customerName: (r.customer_display as string) || (r.customer_name as string) || null,
    openedBy: (r.opened_by_name as string | null) ?? null,
    closedBy: (r.closed_by_name as string | null) ?? null,
    shiftId: r.shift_id as number | null,
  };
}

/** Долги сессии под замком и сколько по каждому клиент уже вернул */
export async function lockSessionDebts(db: Db, sessionId: number): Promise<Array<{ id: number; amount: number; writtenOff: number; paid: number }>> {
  await db.query(`SELECT id FROM debts WHERE ref_type = 'session' AND ref_id = $1 AND voided_at IS NULL ORDER BY id FOR UPDATE`, [sessionId]);
  const { rows } = await db.query<{ id: number; amount: string; written_off: string; paid: string }>(
    `SELECT d.id, d.amount, d.written_off,
            COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.debt_id = d.id AND p.voided_at IS NULL), 0) AS paid
     FROM debts d WHERE d.ref_type = 'session' AND d.ref_id = $1 AND d.voided_at IS NULL ORDER BY d.id DESC`,
    [sessionId],
  );
  return rows.map((r) => ({ id: r.id, amount: num(r.amount), writtenOff: num(r.written_off), paid: num(r.paid) }));
}
