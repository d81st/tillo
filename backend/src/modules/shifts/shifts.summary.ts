import { HttpError } from '../../middleware/errors.js';
import type { Db } from '../../core/db.js';
import { num } from '../../core/db.js';
import { coreNumbers, type ReportFilter } from '../reports/index.js';

export interface ShiftRow {
  id: number;
  status: 'open' | 'closed' | 'confirmed';
  opened_at: Date | null;
  opened_by: number | null;
  closed_at: Date | null;
  closed_by: number | null;
  cash_start: string;
  cash_actual: string | null;
  discrepancy: string | null;
  note: string;
  handover_note: string;
  checklist: { open?: string[]; close?: string[] } | null;
  bar_revision: Array<{ productId: number; name: string; price: number; expected: number; actual: number }> | null;
  bar_shortage: string | null;
  confirmed_at: Date | null;
  opened_by_name: string | null;
  closed_by_name: string | null;
  confirmed_by_name: string | null;
}

export async function loadShift(db: Db, id: number): Promise<ShiftRow> {
  const { rows } = await db.query<ShiftRow>(
    `SELECT sh.id, sh.status, sh.opened_at, sh.opened_by, sh.closed_at, sh.closed_by, sh.cash_start,
            sh.cash_actual, sh.discrepancy, sh.note, sh.handover_note, sh.checklist, sh.bar_revision, sh.bar_shortage, sh.confirmed_at,
            COALESCE(NULLIF(u1.full_name, ''), u1.username) AS opened_by_name,
            COALESCE(NULLIF(u2.full_name, ''), u2.username) AS closed_by_name,
            COALESCE(NULLIF(u3.full_name, ''), u3.username) AS confirmed_by_name
     FROM shifts sh
     LEFT JOIN users u1 ON u1.id = sh.opened_by
     LEFT JOIN users u2 ON u2.id = sh.closed_by
     LEFT JOIN users u3 ON u3.id = sh.confirmed_by
     WHERE sh.id = $1`,
    [id],
  );
  if (!rows[0]) throw new HttpError(404, 'Смена не найдена');
  return rows[0];
}

export function shiftFilter(sh: Pick<ShiftRow, 'id' | 'opened_at' | 'closed_at'>): ReportFilter {
  const to = sh.closed_at ? new Date(sh.closed_at) : new Date(Date.now() + 60000);
  const from = sh.opened_at ? new Date(sh.opened_at) : new Date(to.getTime() - 86400000);
  return { kind: 'shift', shiftId: sh.id, from, to };
}

/** Живая сводка смены: выручка, кассы по каналам, расходы, инкассация, ожидаемая наличка в кассе */
export async function shiftSummary(db: Db, id: number) {
  const sh = await loadShift(db, id);
  const [core, moves, active, debts, movementsList, byStation, byStaff, barNow] = await Promise.all([
    coreNumbers(db, shiftFilter(sh)),
    db.query(
      `SELECT COALESCE(SUM(amount) FILTER (WHERE kind = 'withdrawal'), 0)::bigint AS withdrawals,
              COALESCE(SUM(amount) FILTER (WHERE kind = 'deposit'), 0)::bigint AS deposits
       FROM cash_movements WHERE shift_id = $1`,
      [id],
    ),
    db.query(`SELECT COUNT(*)::int AS n FROM sessions WHERE status = 'active'`),
    db.query(
      `SELECT COALESCE(SUM(amount), 0)::bigint AS total, COUNT(*)::int AS n
       FROM debts WHERE shift_id = $1 AND voided_at IS NULL`,
      [id],
    ),
    db.query(
      `SELECT m.id, m.kind, m.amount, m.comment, m.created_at,
              COALESCE(NULLIF(u.full_name, ''), u.username) AS user_name
       FROM cash_movements m LEFT JOIN users u ON u.id = m.created_by
       WHERE m.shift_id = $1 ORDER BY m.created_at DESC`,
      [id],
    ),
    // Отчёт смены: сколько наиграно по точкам и кто открывал время (только закрытые сессии)
    db.query(
      `SELECT st.name, COUNT(*)::int AS n, COALESCE(SUM(se.minutes), 0)::int AS minutes,
              COALESCE(SUM(COALESCE(se.total_due, se.amount_final)), 0)::bigint AS total
       FROM sessions se JOIN stations st ON st.id = se.station_id
       WHERE se.shift_id = $1 AND se.status = 'closed'
       GROUP BY st.id, st.name ORDER BY total DESC, st.name`,
      [id],
    ),
    db.query(
      `SELECT COALESCE(NULLIF(u.full_name, ''), u.username, '—') AS name, COUNT(*)::int AS n,
              COALESCE(SUM(se.minutes), 0)::int AS minutes,
              COALESCE(SUM(COALESCE(se.total_due, se.amount_final)), 0)::bigint AS total
       FROM sessions se LEFT JOIN users u ON u.id = se.opened_by
       WHERE se.shift_id = $1 AND se.status = 'closed'
       GROUP BY u.id, u.full_name, u.username ORDER BY total DESC`,
      [id],
    ),
    // Открытая смена: что сейчас должно быть на баре — для ревизии при сдаче
    sh.status === 'open'
      ? db.query(
          `SELECT id, name, price, stock_qty, by_weight FROM products
           WHERE track_stock AND (is_active OR stock_qty <> 0) ORDER BY sort_order, name`,
        )
      : Promise.resolve({ rows: [] as Array<Record<string, unknown>> }),
  ]);
  const cashStart = num(sh.cash_start);
  const withdrawals = num(moves.rows[0].withdrawals);
  const deposits = num(moves.rows[0].deposits);
  // Ожидаемая наличка в кассе = на начало + наличные поступления − наличные расходы − изъятия + внесения
  const expectedCash = cashStart + core.cash.totalIn - core.cash.expenses - withdrawals + deposits;
  return {
    id: sh.id,
    status: sh.status,
    openedAt: sh.opened_at,
    openedBy: sh.opened_by_name,
    closedAt: sh.closed_at,
    closedBy: sh.closed_by_name,
    confirmedAt: sh.confirmed_at,
    confirmedBy: sh.confirmed_by_name,
    note: sh.note,
    handoverNote: sh.handover_note ?? '',
    checklist: { open: sh.checklist?.open ?? [], close: sh.checklist?.close ?? [] },
    cashStart,
    cashActual: sh.cash_actual === null ? null : num(sh.cash_actual),
    discrepancy: sh.discrepancy === null ? null : num(sh.discrepancy),
    revenue: core.revenue,
    timeRevenue: core.timeRevenue,
    barRevenue: core.barRevenue,
    visitsCount: core.visitsCount,
    servicesRevenue: core.servicesRevenue,
    roomsRevenue: core.roomsRevenue,
    tournamentRevenue: core.tournamentRevenue,
    staysCount: core.staysCount,
    discounts: core.discounts,
    sessionsCount: core.sessionsCount,
    totalMinutes: core.totalMinutes,
    cash: core.cash,
    card: core.card,
    expenses: core.expenses,
    withdrawals,
    deposits,
    movements: movementsList.rows.map((m) => ({
      id: m.id,
      kind: m.kind,
      amount: num(m.amount),
      comment: m.comment,
      createdAt: m.created_at,
      user: m.user_name,
    })),
    debtsIssued: num(debts.rows[0].total),
    barRevision: sh.bar_revision ?? null,
    barShortage: sh.bar_shortage === null ? null : num(sh.bar_shortage),
    barExpected: barNow.rows.map((r) => ({ productId: r.id as number, name: r.name as string, price: r.price as number, expected: r.stock_qty as number, byWeight: !!r.by_weight })),
    byStation: byStation.rows.map((r) => ({ name: r.name as string, sessions: r.n as number, minutes: r.minutes as number, total: num(r.total) })),
    byStaff: byStaff.rows.map((r) => ({ name: r.name as string, sessions: r.n as number, minutes: r.minutes as number, total: num(r.total) })),
    expectedCash,
    activeSessions: active.rows[0].n,
  };
}
