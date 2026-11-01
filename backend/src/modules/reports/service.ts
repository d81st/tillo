import { config } from '../../config.js';
import type { Db } from '../../lib/db.js';
import { num } from '../../lib/db.js';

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
  debts: string; // по d
  writeoffs: string; // по d
  returns: string; // по r (возвраты товара)
}

function where(f: ReportFilter): Where {
  if (f.kind === 'shift') {
    return {
      params: [f.shiftId, f.from, f.to],
      sessions: `se.status = 'closed' AND se.shift_id = $1`,
      sales: `COALESCE(se.shift_id, s.shift_id) = $1`,
      payments: `p.shift_id = $1`,
      expenses: `e.shift_id = $1`,
      visits: `v.status = 'done' AND v.shift_id = $1`,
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
    debts: `d.created_at >= $1 AND d.created_at < $2`,
    writeoffs: `d.written_off_at >= $1 AND d.written_off_at < $2`,
    returns: `r.created_at >= $1 AND r.created_at < $2`,
  };
}

/** Продажи бара, которые уже «деньги»: оплачены сразу или закрыты вместе с сессией */
const SETTLED_SALES = `s.deleted_at IS NULL AND s.payment_method IS NOT NULL`;

export interface Channel {
  sessions: number;
  /** Салон: оплаты визитов (услуги и товары в чеке визита) */
  services: number;
  bar: number;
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

function emptyChannel(): Channel {
  return { sessions: 0, services: 0, bar: 0, debtRepayments: 0, refunds: 0, totalIn: 0, expenses: 0, net: 0 };
}

/** Основные цифры: выручка, прибыль, кассы по каналам */
export async function coreNumbers(db: Db, f: ReportFilter): Promise<CoreNumbers> {
  const w = where(f);
  const [sess, bar, cogs, pays, exps, vis, rets] = await Promise.all([
    db.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(se.minutes), 0)::int AS minutes,
              COALESCE(SUM(se.amount_final), 0)::bigint AS time_rev,
              COALESCE(SUM(se.discount_amount), 0)::bigint AS disc
       FROM sessions se WHERE ${w.sessions}`,
      w.params.slice(0, f.kind === 'shift' ? 1 : 2),
    ),
    // Сумма бара — по чекам (sales.total); JOIN с sessions 1:1, позиции не участвуют
    db.query(
      `SELECT COUNT(*)::int AS n,
              COUNT(*) FILTER (WHERE s.session_id IS NULL)::int AS standalone_n,
              COALESCE(SUM(s.total), 0)::bigint AS total
       FROM sales s LEFT JOIN sessions se ON se.id = s.session_id
       WHERE ${SETTLED_SALES} AND ${w.sales}`,
      w.params.slice(0, f.kind === 'shift' ? 1 : 2),
    ),
    db.query(
      `SELECT COALESCE(ROUND(SUM(si.qty::numeric * si.unit_cost / si.qty_unit)), 0)::bigint AS cogs
       FROM sale_items si JOIN sales s ON s.id = si.sale_id
       LEFT JOIN sessions se ON se.id = s.session_id
       WHERE ${SETTLED_SALES} AND ${w.sales}`,
      w.params.slice(0, f.kind === 'shift' ? 1 : 2),
    ),
    db.query(
      `SELECT CASE WHEN p.method = 'cash' THEN 'cash' ELSE 'card' END AS ch, p.source, p.kind,
              COALESCE(SUM(p.amount), 0)::bigint AS total
       FROM payments p WHERE p.voided_at IS NULL AND ${w.payments}
       GROUP BY 1, 2, 3`,
      w.params.slice(0, f.kind === 'shift' ? 1 : 2),
    ),
    db.query(
      `SELECT e.payment_method AS ch, COALESCE(SUM(e.amount), 0)::bigint AS total
       FROM expenses e WHERE e.deleted_at IS NULL AND ${w.expenses}
       GROUP BY 1`,
      w.params.slice(0, f.kind === 'shift' ? 1 : 2),
    ),
    db.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(v.services_amount), 0)::bigint AS services,
              COALESCE(SUM(v.discount_amount), 0)::bigint AS disc
       FROM visits v WHERE ${w.visits}`,
      w.params.slice(0, f.kind === 'shift' ? 1 : 2),
    ),
    // Возвраты — в день (смену) возврата: уменьшают продажи и себестоимость (товар вернулся на полку)
    db.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(r.total), 0)::bigint AS total, COALESCE(SUM(r.cost), 0)::bigint AS cost
       FROM sale_returns r WHERE ${w.returns}`,
      w.params.slice(0, f.kind === 'shift' ? 1 : 2),
    ),
  ]);

  const s = sess.rows[0];
  const timeRevenue = num(s.time_rev);
  const returns = num(rets.rows[0].total);
  const barRevenue = num(bar.rows[0].total) - returns;
  const servicesRevenue = num(vis.rows[0].services);
  const discounts = num(s.disc) + num(vis.rows[0].disc);
  const grossRevenue = timeRevenue + barRevenue + servicesRevenue;
  const revenue = grossRevenue - discounts;
  const cogsTotal = num(cogs.rows[0].cogs) - num(rets.rows[0].cost);

  const cash = emptyChannel();
  const card = emptyChannel();
  for (const r of pays.rows) {
    const ch = r.ch === 'cash' ? cash : card;
    const v = num(r.total);
    if (r.kind === 'refund') ch.refunds += v; // отрицательное число
    else if (r.source === 'session') ch.sessions += v;
    else if (r.source === 'visit') ch.services += v;
    else if (r.source === 'sale') ch.bar += v;
    else if (r.source === 'debt') ch.debtRepayments += v;
  }
  for (const r of exps.rows) (r.ch === 'cash' ? cash : card).expenses = num(r.total);
  for (const ch of [cash, card]) {
    ch.totalIn = ch.sessions + ch.services + ch.bar + ch.debtRepayments + ch.refunds;
    ch.net = ch.totalIn - ch.expenses;
  }
  const expenses = cash.expenses + card.expenses;
  const netProfit = revenue - cogsTotal - expenses;

  return {
    sessionsCount: s.n,
    totalMinutes: s.minutes,
    timeRevenue,
    barRevenue,
    visitsCount: vis.rows[0].n,
    servicesRevenue,
    barSalesCount: bar.rows[0].n,
    standaloneSalesCount: bar.rows[0].standalone_n,
    returns,
    returnsCount: rets.rows[0].n,
    discounts,
    grossRevenue,
    revenue,
    cogs: cogsTotal,
    expenses,
    netProfit,
    profitabilityPct: revenue > 0 ? Math.round((netProfit / revenue) * 1000) / 10 : 0,
    cash,
    card,
  };
}

/** Непогашенные долги по всей системе (накопительно, не за период) */
export async function outstandingDebts(db: Db): Promise<{ total: number; customers: number; debts: number }> {
  const { rows } = await db.query(
    `SELECT COALESCE(SUM(rem) FILTER (WHERE rem > 0), 0)::bigint AS total,
            COUNT(DISTINCT customer_id) FILTER (WHERE rem > 0)::int AS customers,
            COUNT(*) FILTER (WHERE rem > 0)::int AS debts
     FROM (
       SELECT d.customer_id, d.amount - d.written_off - COALESCE(p.paid, 0) AS rem
       FROM debts d
       LEFT JOIN (
         SELECT debt_id, SUM(amount) AS paid FROM payments
         WHERE voided_at IS NULL AND debt_id IS NOT NULL GROUP BY debt_id
       ) p ON p.debt_id = d.id
       WHERE d.voided_at IS NULL
     ) x`,
  );
  return { total: num(rows[0].total), customers: rows[0].customers, debts: rows[0].debts };
}

/** Полный отчёт за период / смену */
export async function buildReport(db: Db, f: ReportFilter) {
  const w = where(f);
  const p2 = w.params.slice(0, f.kind === 'shift' ? 1 : 2);
  const tzIdx = p2.length + 1;
  const withTz = [...p2, config.clubTimezone];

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
       WHERE ${SETTLED_SALES} AND s.session_id IS NULL AND ${w.sales} GROUP BY 1`,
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
       WHERE ${SETTLED_SALES} AND ${w.sales} GROUP BY 1`,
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
       WHERE ${SETTLED_SALES} AND s.session_id IS NULL AND ${w.sales}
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
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: config.clubTimezone });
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
  const checks = core.sessionsCount + core.visitsCount + core.standaloneSalesCount;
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

/** Детализация строки отчёта: операции, из которых состоит сумма */
export async function reportDetails(db: Db, f: ReportFilter, kind: string, opts: { method?: string; source?: string; category?: string; zone?: string }) {
  const w = where(f);
  const p2 = w.params.slice(0, f.kind === 'shift' ? 1 : 2);
  const params = [...p2];
  const add = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  switch (kind) {
    case 'payments': {
      const conds = [`p.voided_at IS NULL`, w.payments];
      if (opts.method === 'cash') conds.push(`p.method = 'cash'`);
      if (opts.method === 'card') conds.push(`p.method IN ('card', 'transfer')`);
      if (opts.source === 'refund') conds.push(`p.kind = 'refund'`);
      else if (opts.source) conds.push(`p.source = ${add(opts.source)} AND p.kind <> 'refund'`);
      const { rows } = await db.query(
        `SELECT p.id, p.created_at, p.amount, p.method, p.source, p.kind, p.session_id, p.sale_id, p.debt_id, p.note,
                st.name AS station_name, c.name AS customer_name,
                COALESCE(NULLIF(u.full_name, ''), u.username) AS user_name
         FROM payments p
         LEFT JOIN sessions se ON se.id = p.session_id
         LEFT JOIN stations st ON st.id = se.station_id
         LEFT JOIN debts d ON d.id = p.debt_id
         LEFT JOIN customers c ON c.id = d.customer_id
         LEFT JOIN users u ON u.id = p.created_by
         WHERE ${conds.join(' AND ')}
         ORDER BY p.created_at DESC LIMIT 300`,
        params,
      );
      return rows.map((r) => ({
        id: r.id,
        at: r.created_at,
        amount: num(r.amount),
        title:
          r.kind === 'refund'
            ? `Возврат · ${r.station_name ?? 'сессия'} #${r.session_id}`
            : r.source === 'session'
              ? `${r.kind === 'prepaid' ? 'Предоплата' : 'Сессия'} #${r.session_id} · ${r.station_name ?? ''}`
              : r.source === 'sale'
                ? `Бар, чек #${r.sale_id}`
                : `Погашение долга · ${r.customer_name ?? ''}`,
        subtitle: `${r.method === 'cash' ? 'Наличные' : 'Карта'} · ${r.user_name ?? ''}`,
      }));
    }
    case 'expenses': {
      const conds = [`e.deleted_at IS NULL`, w.expenses];
      if (opts.method) conds.push(`e.payment_method = ${add(opts.method)}`);
      if (opts.category) conds.push(`e.category = ${add(opts.category)}`);
      const { rows } = await db.query(
        `SELECT e.id, e.created_at, e.amount, e.category, e.payment_method, e.comment,
                COALESCE(NULLIF(u.full_name, ''), u.username) AS user_name
         FROM expenses e LEFT JOIN users u ON u.id = e.created_by
         WHERE ${conds.join(' AND ')} ORDER BY e.created_at DESC LIMIT 300`,
        params,
      );
      return rows.map((r) => ({
        id: r.id,
        at: r.created_at,
        amount: -num(r.amount),
        title: r.comment || r.category,
        subtitle: `${r.payment_method === 'cash' ? 'Наличные' : 'Карта'} · ${r.user_name ?? ''}`,
        category: r.category,
      }));
    }
    case 'debts': {
      const conds = [`d.voided_at IS NULL`, w.debts];
      if (opts.source) conds.push(`d.source = ${add(opts.source)}`);
      const { rows } = await db.query(
        `SELECT d.id, d.created_at, d.amount, d.source, d.reason, d.session_id, d.sale_id, c.name AS customer_name,
                COALESCE(NULLIF(u.full_name, ''), u.username) AS user_name
         FROM debts d JOIN customers c ON c.id = d.customer_id LEFT JOIN users u ON u.id = d.created_by
         WHERE ${conds.join(' AND ')} ORDER BY d.created_at DESC LIMIT 300`,
        params,
      );
      return rows.map((r) => ({
        id: r.id,
        at: r.created_at,
        amount: num(r.amount),
        title: `${r.customer_name} · ${r.reason || (r.source === 'session' ? `сессия #${r.session_id}` : r.source === 'sale' ? `бар, чек #${r.sale_id}` : 'долг')}`,
        subtitle: r.user_name ?? '',
      }));
    }
    case 'sessions': {
      const conds = [w.sessions];
      if (opts.zone !== undefined) conds.push(`st.zone = ${add(opts.zone)}`);
      const { rows } = await db.query(
        `SELECT se.id, se.ended_at, se.amount_final, se.minutes, se.discount_amount, se.discount_reason, st.name AS station_name,
                COALESCE(NULLIF(u.full_name, ''), u.username) AS user_name
         FROM sessions se JOIN stations st ON st.id = se.station_id LEFT JOIN users u ON u.id = se.closed_by
         WHERE ${conds.join(' AND ')} ORDER BY se.ended_at DESC LIMIT 300`,
        params,
      );
      return rows.map((r) => ({
        id: r.id,
        at: r.ended_at,
        amount: num(r.amount_final),
        title: `${r.station_name} · сессия #${r.id}`,
        subtitle: `${r.minutes ?? 0} мин · ${r.user_name ?? ''}`,
      }));
    }
    case 'discounts': {
      const { rows } = await db.query(
        `SELECT se.id, se.ended_at, se.discount_amount, se.discount_reason, st.name AS station_name,
                COALESCE(NULLIF(u.full_name, ''), u.username) AS user_name
         FROM sessions se JOIN stations st ON st.id = se.station_id LEFT JOIN users u ON u.id = se.closed_by
         WHERE ${w.sessions} AND se.discount_amount > 0 ORDER BY se.ended_at DESC LIMIT 300`,
        params,
      );
      return rows.map((r) => ({
        id: r.id,
        at: r.ended_at,
        amount: -num(r.discount_amount),
        title: `${r.station_name} #${r.id} · ${r.discount_reason}`,
        subtitle: r.user_name ?? '',
      }));
    }
    case 'bar': {
      const { rows } = await db.query(
        `SELECT s.id, COALESCE(se.ended_at, s.created_at) AS at, s.total, s.session_id, st.name AS station_name,
                COALESCE(NULLIF(u.full_name, ''), u.username) AS user_name,
                (SELECT string_agg(si.product_name || CASE WHEN si.qty_unit = 1000 THEN ' ' || TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM TO_CHAR(si.qty / 1000.0, 'FM999990.000'))) || ' кг' ELSE '×' || si.qty END, ', ' ORDER BY si.id) FROM sale_items si WHERE si.sale_id = s.id) AS items
         FROM sales s LEFT JOIN sessions se ON se.id = s.session_id
         LEFT JOIN stations st ON st.id = se.station_id LEFT JOIN users u ON u.id = s.created_by
         WHERE ${SETTLED_SALES} AND ${w.sales} ORDER BY at DESC LIMIT 300`,
        params,
      );
      return rows.map((r) => ({
        id: r.id,
        at: r.at,
        amount: num(r.total),
        title: r.items ?? `Чек #${r.id}`,
        subtitle: `${r.session_id ? `на ${r.station_name}` : 'касса'} · ${r.user_name ?? ''}`,
      }));
    }
    default:
      return [];
  }
}
