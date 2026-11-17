import { config } from '../../config.js';
import type { Db } from '../../core/db.js';
import { num } from '../../core/db.js';
import { coreNumbers, outstandingDebts } from './reports.core.js';
import { where, SETTLED_SALES, type ReportFilter } from './reports.filter.js';

/** Полный отчёт за период / смену. brief — для пульта: те же итоги, без срезов и без сравнения периодов. */
export async function buildReport(db: Db, f: ReportFilter, opts?: { brief?: boolean }) {
  if (opts?.brief) return briefReport(db, f);
  const w = where(f);
  const p2 = w.params.slice(0, f.kind === 'shift' ? 1 : 2);
  const tzIdx = p2.length + 1;
  const withTz = [...p2, config.businessTimezone];

  const [
    core,
    outstanding,
    debtsIssued,
    writeoffs,
    byZone,
    byStation,
    expByCat,
    byHourSessions,
    byHourSales,
    byDaySessions,
    byDaySales,
    topProducts,
    discountReasons,
    byEmployeeSessions,
    byEmployeeSales,
    shortages,
    stationsCount,
    repaymentReview,
  ] = await Promise.all([
    coreNumbers(db, f),
    outstandingDebts(db),
    db.query(
      `SELECT d.source, COALESCE(SUM(d.amount), 0)::bigint AS total, COUNT(*)::int AS n
       FROM debts d WHERE d.voided_at IS NULL AND ${w.debts} GROUP BY d.source`,
      p2,
    ),
    db.query(
      `SELECT COALESCE(SUM(d.written_off), 0)::bigint AS total FROM debts d
       WHERE d.voided_at IS NULL AND d.written_off > 0 AND ${w.writeoffs}`,
      [f.from, f.to],
    ),
    db.query(
      `SELECT st.zone, COUNT(*)::int AS n, COALESCE(SUM(se.minutes), 0)::int AS minutes,
              COALESCE(SUM(se.amount_final), 0)::bigint AS revenue
       FROM sessions se JOIN stations st ON st.id = se.station_id
       WHERE ${w.sessions} GROUP BY st.zone ORDER BY revenue DESC`,
      p2,
    ),
    db.query(
      `SELECT st.id, st.name, st.zone, COUNT(*)::int AS n, COALESCE(SUM(se.minutes), 0)::int AS minutes,
              COALESCE(SUM(se.amount_final), 0)::bigint AS revenue
       FROM sessions se JOIN stations st ON st.id = se.station_id
       WHERE ${w.sessions} GROUP BY st.id, st.name, st.zone ORDER BY revenue DESC`,
      p2,
    ),
    db.query(
      `SELECT e.category, COALESCE(SUM(e.amount), 0)::bigint AS total, COUNT(*)::int AS n
       FROM expenses e WHERE e.deleted_at IS NULL AND ${w.expenses} GROUP BY e.category ORDER BY total DESC`,
      p2,
    ),
    db.query(
      `SELECT EXTRACT(HOUR FROM se.ended_at AT TIME ZONE $${tzIdx})::int AS h,
              COALESCE(SUM(COALESCE(se.total_due, se.amount_final)), 0)::bigint AS revenue, COUNT(*)::int AS n
       FROM sessions se WHERE ${w.sessions} GROUP BY 1`,
      withTz,
    ),
    db.query(
      `SELECT EXTRACT(HOUR FROM s.created_at AT TIME ZONE $${tzIdx})::int AS h,
              COALESCE(SUM(s.total), 0)::bigint AS revenue
       FROM sales s LEFT JOIN sessions se ON se.id = s.session_id
       WHERE ${SETTLED_SALES} AND s.session_id IS NULL AND s.stay_id IS NULL AND ${w.sales} GROUP BY 1`,
      withTz,
    ),
    db.query(
      `SELECT (se.ended_at AT TIME ZONE $${tzIdx})::date::text AS day, COUNT(*)::int AS n,
              COALESCE(SUM(se.minutes), 0)::int AS minutes,
              COALESCE(SUM(se.amount_final), 0)::bigint AS time_rev,
              COALESCE(SUM(se.discount_amount), 0)::bigint AS disc
       FROM sessions se WHERE ${w.sessions} GROUP BY 1 ORDER BY 1`,
      withTz,
    ),
    db.query(
      `SELECT (COALESCE(se.ended_at, s.created_at) AT TIME ZONE $${tzIdx})::date::text AS day,
              COALESCE(SUM(s.total), 0)::bigint AS revenue
       FROM sales s LEFT JOIN sessions se ON se.id = s.session_id
       WHERE ${SETTLED_SALES} AND s.stay_id IS NULL AND ${w.sales} GROUP BY 1`,
      withTz,
    ),
    db.query(
      `SELECT si.product_name AS name, SUM(si.qty)::int AS qty, MAX(si.qty_unit)::int AS qty_unit,
              COALESCE(SUM(si.amount), 0)::bigint AS revenue,
              COALESCE(ROUND(SUM(si.qty::numeric * si.unit_cost / si.qty_unit)), 0)::bigint AS cogs
       FROM sale_items si JOIN sales s ON s.id = si.sale_id
       LEFT JOIN sessions se ON se.id = s.session_id
       WHERE ${SETTLED_SALES} AND ${w.sales}
       GROUP BY si.product_name ORDER BY revenue DESC LIMIT 10`,
      p2,
    ),
    db.query(
      `SELECT se.discount_reason AS reason, COUNT(*)::int AS n, COALESCE(SUM(se.discount_amount), 0)::bigint AS total
       FROM sessions se WHERE ${w.sessions} AND se.discount_amount > 0
       GROUP BY se.discount_reason ORDER BY total DESC`,
      p2,
    ),
    db.query(
      `SELECT se.closed_by AS uid, COALESCE(NULLIF(u.full_name, ''), u.username) AS name,
              COUNT(*)::int AS n, COALESCE(SUM(COALESCE(se.total_due, se.amount_final)), 0)::bigint AS revenue,
              COALESCE(SUM(se.discount_amount), 0)::bigint AS disc
       FROM sessions se LEFT JOIN users u ON u.id = se.closed_by
       WHERE ${w.sessions} GROUP BY se.closed_by, u.full_name, u.username`,
      p2,
    ),
    db.query(
      `SELECT s.created_by AS uid, COALESCE(NULLIF(u.full_name, ''), u.username) AS name,
              COUNT(*)::int AS n, COALESCE(SUM(s.total), 0)::bigint AS revenue
       FROM sales s LEFT JOIN sessions se ON se.id = s.session_id JOIN users u ON u.id = s.created_by
       WHERE ${SETTLED_SALES} AND s.session_id IS NULL AND s.stay_id IS NULL AND ${w.sales}
       GROUP BY s.created_by, u.full_name, u.username`,
      p2,
    ),
    db.query(
      f.kind === 'shift'
        ? `SELECT sh.closed_by AS uid, COALESCE(SUM(sh.discrepancy), 0)::bigint AS diff FROM shifts sh
           WHERE sh.id = $1 AND sh.discrepancy IS NOT NULL GROUP BY sh.closed_by`
        : `SELECT sh.closed_by AS uid, COALESCE(SUM(sh.discrepancy), 0)::bigint AS diff FROM shifts sh
           WHERE sh.closed_at >= $1 AND sh.closed_at < $2 AND sh.discrepancy IS NOT NULL GROUP BY sh.closed_by`,
      p2,
    ),
    db.query(`SELECT COUNT(*)::int AS n FROM stations WHERE is_active`),
    db.query(
      `SELECT COALESCE(SUM(p.amount) FILTER (WHERE p.review_status = 'pending'), 0)::bigint AS pending,
              COALESCE(SUM(p.amount) FILTER (WHERE p.review_status = 'disputed'), 0)::bigint AS disputed
       FROM payments p WHERE p.source = 'debt' AND p.voided_at IS NULL AND ${w.payments}`,
      p2,
    ),
  ]);

  const debtsBySource = { session: 0, sale: 0, manual: 0 };
  for (const r of debtsIssued.rows) debtsBySource[r.source as keyof typeof debtsBySource] = num(r.total);
  const debtsIssuedTotal = debtsBySource.session + debtsBySource.sale + debtsBySource.manual;

  // По часам: выручка сессий (по времени закрытия) + отдельные продажи бара
  const byHour = Array.from({ length: 24 }, (_, h) => ({ hour: h, revenue: 0, sessions: 0 }));
  for (const r of byHourSessions.rows) {
    byHour[r.h].revenue += num(r.revenue);
    byHour[r.h].sessions += r.n;
  }
  for (const r of byHourSales.rows) byHour[r.h].revenue += num(r.revenue);

  // По дням: весь интервал, пустые дни — нулями
  const dayMap = new Map<string, { day: string; sessionsCount: number; totalMinutes: number; revenue: number; barRevenue: number; discounts: number; totalRevenue: number }>();
  const ensureDay = (day: string) => {
    if (!dayMap.has(day)) dayMap.set(day, { day, sessionsCount: 0, totalMinutes: 0, revenue: 0, barRevenue: 0, discounts: 0, totalRevenue: 0 });
    return dayMap.get(day)!;
  };
  if (f.kind === 'range') {
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: config.businessTimezone });
    for (let t = f.from.getTime(); t < f.to.getTime(); t += 86400000) ensureDay(fmt.format(new Date(t)));
  }
  for (const r of byDaySessions.rows) {
    const d = ensureDay(r.day);
    d.sessionsCount = r.n;
    d.totalMinutes = r.minutes;
    d.revenue = num(r.time_rev);
    d.discounts = num(r.disc);
  }
  for (const r of byDaySales.rows) ensureDay(r.day).barRevenue = num(r.revenue);
  const days = [...dayMap.values()].sort((a, b) => a.day.localeCompare(b.day));
  for (const d of days) d.totalRevenue = d.revenue + d.barRevenue - d.discounts;

  // Срез по работникам
  const emp = new Map<number, { userId: number; name: string; sessions: number; sales: number; revenue: number; discounts: number; shortage: number }>();
  const ensureEmp = (uid: number, name: string) => {
    if (!emp.has(uid)) emp.set(uid, { userId: uid, name, sessions: 0, sales: 0, revenue: 0, discounts: 0, shortage: 0 });
    return emp.get(uid)!;
  };
  for (const r of byEmployeeSessions.rows) {
    if (r.uid === null) continue;
    const e = ensureEmp(r.uid, r.name);
    e.sessions += r.n;
    e.revenue += num(r.revenue);
    e.discounts += num(r.disc);
  }
  for (const r of byEmployeeSales.rows) {
    const e = ensureEmp(r.uid, r.name);
    e.sales += r.n;
    e.revenue += num(r.revenue);
  }
  for (const r of shortages.rows) {
    if (r.uid === null) continue;
    const e = emp.get(r.uid);
    if (e) e.shortage += num(r.diff);
  }

  // Чеки: закрытые сессии + оплаченные визиты салона + отдельные продажи бара
  const checks = core.sessionsCount + core.visitsCount + core.standaloneSalesCount + core.staysCount;
  const periodMinutes = Math.max(1, Math.round((Math.min(f.to.getTime(), Date.now()) - f.from.getTime()) / 60000));
  const occupancyPct =
    stationsCount.rows[0].n > 0
      ? Math.min(100, Math.round((core.totalMinutes / (stationsCount.rows[0].n * periodMinutes)) * 1000) / 10)
      : 0;

  return {
    kpi: {
      revenue: core.revenue,
      grossRevenue: core.grossRevenue,
      netProfit: core.netProfit,
      profitabilityPct: core.profitabilityPct,
      cashNet: core.cash.net,
      cardNet: core.card.net,
      sessionsCount: core.sessionsCount,
      totalMinutes: core.totalMinutes,
      avgCheck: checks > 0 ? Math.round(core.revenue / checks) : 0,
      checksCount: checks,
      avgSessionMinutes: core.sessionsCount > 0 ? Math.round(core.totalMinutes / core.sessionsCount) : 0,
      occupancyPct,
      barMarginPct: core.barRevenue > 0 ? Math.round(((core.barRevenue - core.cogs) / core.barRevenue) * 1000) / 10 : 0,
    },
    cash: core.cash,
    card: core.card,
    debts: {
      issued: debtsIssuedTotal,
      issuedFromSessions: debtsBySource.session,
      issuedFromBar: debtsBySource.sale,
      issuedManual: debtsBySource.manual,
      repaid: core.cash.debtRepayments + core.card.debtRepayments,
      repaidCash: core.cash.debtRepayments,
      repaidCard: core.card.debtRepayments,
      // Погашения, которые владелец ещё не утвердил (или отметил «не сходится»)
      repaidPending: num(repaymentReview.rows[0]?.pending),
      repaidDisputed: num(repaymentReview.rows[0]?.disputed),
      writtenOff: num(writeoffs.rows[0].total),
      outstandingTotal: outstanding.total,
      outstandingCustomers: outstanding.customers,
    },
    directions: {
      byZone: byZone.rows.map((r) => ({ zone: r.zone as string, sessionsCount: r.n, totalMinutes: r.minutes, revenue: num(r.revenue) })),
      timeRevenue: core.timeRevenue,
      barRevenue: core.barRevenue,
      barSalesCount: core.barSalesCount,
      // Возвраты товара (уже вычтены из barRevenue)
      returns: core.returns,
      returnsCount: core.returnsCount,
      // Салон: оплаченные визиты и выручка за услуги
      servicesRevenue: core.servicesRevenue,
      staysCount: core.staysCount,
      roomsRevenue: core.roomsRevenue,
      tournamentRevenue: core.tournamentRevenue,
      tuitionRevenue: core.tuitionRevenue,
      pcRevenue: core.pcRevenue,
      pcSessionsCount: core.pcSessionsCount,
      pcMinutes: core.pcMinutes,
      visitsCount: core.visitsCount,
      cogs: core.cogs,
      barMargin: core.barRevenue - core.cogs,
      discounts: core.discounts,
      expenses: core.expenses,
      revenue: core.revenue,
      netProfit: core.netProfit,
    },
    expensesByCategory: expByCat.rows.map((r) => ({ category: r.category, total: num(r.total), count: r.n })),
    byStation: byStation.rows.map((r) => ({
      stationId: r.id,
      name: r.name,
      zone: r.zone,
      sessionsCount: r.n,
      totalMinutes: r.minutes,
      revenue: num(r.revenue),
    })),
    byHour,
    days,
    topProducts: topProducts.rows.map((r) => ({ name: r.name, qty: r.qty, qtyUnit: r.qty_unit ?? 1, revenue: num(r.revenue), cogs: num(r.cogs) })),
    discountReasons: discountReasons.rows.map((r) => ({ reason: r.reason || 'Без причины', count: r.n, total: num(r.total) })),
    byEmployee: [...emp.values()]
      .map((e) => ({ ...e, avgCheck: e.sessions + e.sales > 0 ? Math.round(e.revenue / (e.sessions + e.sales)) : 0 }))
      .sort((a, b) => b.revenue - a.revenue),
  };
}

/** Пульт: прибыль, кассы, выручка по часам и топ товаров. Остальные срезы пустые, чтобы форма ответа не менялась. */
async function briefReport(db: Db, f: ReportFilter) {
  const w = where(f);
  const p2 = w.params.slice(0, f.kind === 'shift' ? 1 : 2);
  const tzIdx = p2.length + 1;
  const withTz = [...p2, config.businessTimezone];
  const [core, byHourSessions, byHourSales, topProducts] = await Promise.all([
    coreNumbers(db, f),
    db.query(
      `SELECT EXTRACT(HOUR FROM se.ended_at AT TIME ZONE $${tzIdx})::int AS h,
              COALESCE(SUM(COALESCE(se.total_due, se.amount_final)), 0)::bigint AS revenue, COUNT(*)::int AS n
       FROM sessions se WHERE ${w.sessions} GROUP BY 1`,
      withTz,
    ),
    db.query(
      `SELECT EXTRACT(HOUR FROM s.created_at AT TIME ZONE $${tzIdx})::int AS h,
              COALESCE(SUM(s.total), 0)::bigint AS revenue
       FROM sales s LEFT JOIN sessions se ON se.id = s.session_id
       WHERE ${SETTLED_SALES} AND s.session_id IS NULL AND s.stay_id IS NULL AND ${w.sales} GROUP BY 1`,
      withTz,
    ),
    db.query(
      `SELECT si.product_name AS name, SUM(si.qty)::int AS qty, MAX(si.qty_unit)::int AS qty_unit,
              COALESCE(SUM(si.amount), 0)::bigint AS revenue,
              COALESCE(ROUND(SUM(si.qty::numeric * si.unit_cost / si.qty_unit)), 0)::bigint AS cogs
       FROM sale_items si JOIN sales s ON s.id = si.sale_id
       LEFT JOIN sessions se ON se.id = s.session_id
       WHERE ${SETTLED_SALES} AND ${w.sales}
       GROUP BY si.product_name ORDER BY revenue DESC LIMIT 10`,
      p2,
    ),
  ]);
  const byHour = Array.from({ length: 24 }, (_, h) => ({ hour: h, revenue: 0, sessions: 0 }));
  for (const r of byHourSessions.rows) {
    byHour[r.h].revenue += num(r.revenue);
    byHour[r.h].sessions += r.n;
  }
  for (const r of byHourSales.rows) byHour[r.h].revenue += num(r.revenue);
  const checks = core.sessionsCount + core.visitsCount + core.standaloneSalesCount + core.staysCount;
  return {
    kpi: {
      revenue: core.revenue,
      grossRevenue: core.grossRevenue,
      netProfit: core.netProfit,
      profitabilityPct: core.profitabilityPct,
      cashNet: core.cash.net,
      cardNet: core.card.net,
      sessionsCount: core.sessionsCount,
      totalMinutes: core.totalMinutes,
      avgCheck: checks > 0 ? Math.round(core.revenue / checks) : 0,
      checksCount: checks,
      avgSessionMinutes: core.sessionsCount > 0 ? Math.round(core.totalMinutes / core.sessionsCount) : 0,
      occupancyPct: 0,
      barMarginPct: core.barRevenue > 0 ? Math.round(((core.barRevenue - core.cogs) / core.barRevenue) * 1000) / 10 : 0,
    },
    cash: core.cash,
    card: core.card,
    debts: {
      issued: 0,
      issuedFromSessions: 0,
      issuedFromBar: 0,
      issuedManual: 0,
      repaid: core.cash.debtRepayments + core.card.debtRepayments,
      repaidCash: core.cash.debtRepayments,
      repaidCard: core.card.debtRepayments,
      repaidPending: 0,
      repaidDisputed: 0,
      writtenOff: 0,
      outstandingTotal: 0,
      outstandingCustomers: 0,
    },
    directions: {
      byZone: [],
      timeRevenue: core.timeRevenue,
      barRevenue: core.barRevenue,
      barSalesCount: core.barSalesCount,
      returns: core.returns,
      returnsCount: core.returnsCount,
      servicesRevenue: core.servicesRevenue,
      staysCount: core.staysCount,
      roomsRevenue: core.roomsRevenue,
      tournamentRevenue: core.tournamentRevenue,
      tuitionRevenue: core.tuitionRevenue,
      pcRevenue: core.pcRevenue,
      pcSessionsCount: core.pcSessionsCount,
      pcMinutes: core.pcMinutes,
      visitsCount: core.visitsCount,
      cogs: core.cogs,
      barMargin: core.barRevenue - core.cogs,
      discounts: core.discounts,
      expenses: core.expenses,
      revenue: core.revenue,
      netProfit: core.netProfit,
    },
    expensesByCategory: [],
    byStation: [],
    byHour,
    days: [],
    topProducts: topProducts.rows.map((r) => ({ name: r.name, qty: r.qty, qtyUnit: r.qty_unit ?? 1, revenue: num(r.revenue), cogs: num(r.cogs) })),
    discountReasons: [],
    byEmployee: [],
  };
}
