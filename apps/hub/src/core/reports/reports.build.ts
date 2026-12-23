import { config } from '../../config.js';
import type { Db } from '../lib/db.js';
import { num } from '../lib/db.js';
import { coreNumbers, outstandingDebts } from './reports.core.js';
import { where, SETTLED_SALES, type CoreNumbers, type ReportFilter } from './reports.filter.js';
import { reportParts, saleAt, saleInBar, salesJoins, saleStandalone, type ReportBuilder } from './reports.parts.js';

type Row = Record<string, number | string>;

/** Срезы отчёта, в которые ядро и части отраслей складывают свои строки */
function builder(f: ReportFilter, opts: { days: boolean }) {
  const keys = { hour: [] as string[], day: [] as string[], employee: [] as string[] };
  const zero = (row: Row, list: string[]) => {
    for (const k of list) row[k] ??= 0;
    return row;
  };
  const hours: Array<Record<string, number>> = Array.from({ length: 24 }, (_, h) => ({ hour: h, revenue: 0 }));
  const days = new Map<string, Row>();
  const emp = new Map<number, Row>();
  const checks = new Map<number, number>();
  const b: ReportBuilder = {
    hour: (h) => zero(hours[h], keys.hour) as Record<string, number>,
    day: (d) => {
      if (!days.has(d)) days.set(d, { day: d, revenue: 0, barRevenue: 0, discounts: 0, totalRevenue: 0 });
      return zero(days.get(d)!, keys.day);
    },
    employee: (uid, name) => {
      if (!emp.has(uid)) emp.set(uid, { userId: uid, name, sales: 0, revenue: 0, discounts: 0, shortage: 0 });
      return zero(emp.get(uid)!, keys.employee);
    },
    checks: (uid, n) => checks.set(uid, (checks.get(uid) ?? 0) + n),
    keys: (where, list) => {
      keys[where].push(...list);
      if (where === 'hour') for (const h of hours) zero(h, list);
      if (where === 'day') for (const d of days.values()) zero(d, list);
      if (where === 'employee') for (const e of emp.values()) zero(e, list);
    },
    kpi: {},
    directions: {},
    top: {},
  };
  // По дням: весь интервал, пустые дни — нулями
  if (opts.days && f.kind === 'range') {
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: config.businessTimezone });
    for (let t = f.from.getTime(); t < f.to.getTime(); t += 86400000) b.day(fmt.format(new Date(t)));
  }
  return {
    b,
    hours,
    findEmployee: (uid: number) => emp.get(uid),
    days: () => {
      const list = [...days.values()].sort((x, y) => String(x.day).localeCompare(String(y.day)));
      for (const d of list) d.totalRevenue = Number(d.revenue) + Number(d.barRevenue) - Number(d.discounts);
      return list;
    },
    employees: () =>
      [...emp.values()]
        .map((e) => {
          const n = Number(e.sales) + (checks.get(Number(e.userId)) ?? 0);
          return { ...e, avgCheck: n > 0 ? Math.round(Number(e.revenue) / n) : 0 } as Row;
        })
        .sort((x, y) => Number(y.revenue) - Number(x.revenue)),
  };
}

/** Части отраслей дописывают срезы; numbers — цифры ядра и частей для их KPI */
async function partSlices(db: Db, f: ReportFilter, b: ReportBuilder, core: CoreNumbers, brief: boolean) {
  const w = where(f);
  const p2 = w.params.slice(0, f.kind === 'shift' ? 1 : 2);
  const ctx = { w, p2, withTz: [...p2, config.businessTimezone], tzIdx: p2.length + 1, brief, numbers: { ...core.parts } };
  for (const part of reportParts()) await part.report?.(db, f, b, ctx);
  await earnedSlices(db, f, b, ctx);
}

/**
 * Выручка отраслей и возвраты товара по часам, дням и сотрудникам. Сумма часов и сумма дней обязаны равняться выручке отчёта —
 * это держат случайные вечера (api-tests/evening.ts). Возврат — в час и день возврата, как в итоге; сотруднику не вычитается:
 * вернуть мог не тот, кто продал.
 */
async function earnedSlices(db: Db, f: ReportFilter, b: ReportBuilder, c: { w: ReturnType<typeof where>; withTz: unknown[]; tzIdx: number; brief: boolean }) {
  const rows = [`SELECT r.created_at AS at, -r.total AS amount, 0 AS discount, NULL::int AS uid, TRUE AS bar FROM sale_returns r WHERE ${c.w.returns}`];
  for (const { earned: e } of reportParts()) {
    if (!e) continue;
    rows.push(
      'source' in e
        ? `SELECT p.created_at, p.amount, 0, p.created_by, FALSE FROM payments p WHERE p.voided_at IS NULL AND p.source = '${e.source}' AND ${c.w.payments}`
        : `SELECT ${e.at}, ${e.amount}, ${e.discount ?? '0'}, ${e.by ?? 'NULL::int'}, FALSE FROM ${e.from(f)}`,
    );
  }
  const { rows: out } = await db.query(
    `SELECT EXTRACT(HOUR FROM x.at AT TIME ZONE $${c.tzIdx})::int AS h, (x.at AT TIME ZONE $${c.tzIdx})::date::text AS day, x.bar, x.uid,
            COALESCE(NULLIF(u.full_name, ''), u.username) AS name, COUNT(*)::int AS n, SUM(x.amount)::bigint AS amount, SUM(x.discount)::bigint AS discount
     FROM (${rows.join(' UNION ALL ')}) x LEFT JOIN users u ON u.id = x.uid GROUP BY 1, 2, 3, 4, 5`,
    c.withTz,
  );
  const plus = (row: Row, key: string, v: number) => (row[key] = Number(row[key]) + v);
  for (const r of out) {
    const [amount, discount] = [num(r.amount), num(r.discount)];
    b.hour(r.h).revenue += amount - discount;
    if (c.brief) continue;
    plus(b.day(r.day), r.bar ? 'barRevenue' : 'revenue', amount);
    plus(b.day(r.day), 'discounts', discount);
    if (r.uid === null) continue;
    const e = b.employee(r.uid, r.name);
    plus(e, 'revenue', amount - discount);
    plus(e, 'discounts', discount);
    b.checks(r.uid, r.n);
  }
}

function kpiOf(core: CoreNumbers, b: ReportBuilder) {
  const checks = core.checksCount;
  return {
    revenue: core.revenue,
    grossRevenue: core.grossRevenue,
    netProfit: core.netProfit,
    profitabilityPct: core.profitabilityPct,
    cashNet: core.cash.net,
    cardNet: core.card.net,
    avgCheck: checks > 0 ? Math.round(core.revenue / checks) : 0,
    checksCount: checks,
    barMarginPct: core.barRevenue > 0 ? Math.round(((core.barRevenue - core.cogs) / core.barRevenue) * 1000) / 10 : 0,
    ...b.kpi,
  };
}

function directionsOf(core: CoreNumbers, b: ReportBuilder) {
  return {
    ...b.directions,
    ...core.parts,
    barRevenue: core.barRevenue,
    barSalesCount: core.barSalesCount,
    // Возвраты товара (уже вычтены из barRevenue)
    returns: core.returns,
    returnsCount: core.returnsCount,
    cogs: core.cogs,
    barMargin: core.barRevenue - core.cogs,
    discounts: core.discounts,
    expenses: core.expenses,
    revenue: core.revenue,
    netProfit: core.netProfit,
  };
}

/** Полный отчёт за период / смену. brief — для пульта: те же итоги, без срезов и без сравнения периодов. */
export async function buildReport(db: Db, f: ReportFilter, opts?: { brief?: boolean }) {
  if (opts?.brief) return briefReport(db, f);
  const w = where(f);
  const p2 = w.params.slice(0, f.kind === 'shift' ? 1 : 2);
  const tzIdx = p2.length + 1;
  const withTz = [...p2, config.businessTimezone];

  const [core, outstanding, debtsIssued, writeoffs, expByCat, byHourSales, byDaySales, topProducts, byEmployeeSales, shortages, repaymentReview] =
    await Promise.all([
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
        `SELECT e.category, COALESCE(SUM(e.amount), 0)::bigint AS total, COUNT(*)::int AS n
         FROM expenses e WHERE e.deleted_at IS NULL AND ${w.expenses} GROUP BY e.category ORDER BY total DESC`,
        p2,
      ),
      hourSales(db, w, withTz, tzIdx),
      db.query(
        `SELECT (${saleAt()} AT TIME ZONE $${tzIdx})::date::text AS day,
                COALESCE(SUM(s.total), 0)::bigint AS revenue
         FROM sales s ${salesJoins()}
         WHERE ${SETTLED_SALES} AND ${saleInBar()} AND ${w.sales} GROUP BY 1`,
        withTz,
      ),
      topSold(db, w, p2),
      db.query(
        `SELECT s.created_by AS uid, COALESCE(NULLIF(u.full_name, ''), u.username) AS name,
                COUNT(*)::int AS n, COALESCE(SUM(s.total), 0)::bigint AS revenue
         FROM sales s ${salesJoins()} JOIN users u ON u.id = s.created_by
         WHERE ${SETTLED_SALES} AND ${saleStandalone()} AND ${w.sales}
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
      db.query(
        `SELECT COALESCE(SUM(p.amount) FILTER (WHERE p.review_status = 'pending'), 0)::bigint AS pending,
                COALESCE(SUM(p.amount) FILTER (WHERE p.review_status = 'disputed'), 0)::bigint AS disputed
         FROM payments p WHERE p.source = 'debt' AND p.voided_at IS NULL AND ${w.payments}`,
        p2,
      ),
    ]);

  const { b, hours, days, employees, findEmployee } = builder(f, { days: true });
  // Части отраслей — первыми: их сотрудники и дни идут в общий срез раньше продаж, как было
  await partSlices(db, f, b, core, false);
  for (const r of byHourSales.rows) b.hour(r.h).revenue += num(r.revenue);
  for (const r of byDaySales.rows) {
    const d = b.day(r.day);
    d.barRevenue = Number(d.barRevenue) + num(r.revenue);
  }
  for (const r of byEmployeeSales.rows) {
    const e = b.employee(r.uid, r.name);
    e.sales = Number(e.sales) + r.n;
    e.revenue = Number(e.revenue) + num(r.revenue);
  }
  for (const r of shortages.rows) {
    if (r.uid === null) continue;
    const e = findEmployee(r.uid);
    if (e) e.shortage = Number(e.shortage) + num(r.diff);
  }

  const debtsBySource = { session: 0, sale: 0, manual: 0 };
  for (const r of debtsIssued.rows) debtsBySource[r.source as keyof typeof debtsBySource] = num(r.total);
  const debtsIssuedTotal = debtsBySource.session + debtsBySource.sale + debtsBySource.manual;

  return {
    ...b.top,
    kpi: kpiOf(core, b),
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
    directions: directionsOf(core, b),
    expensesByCategory: expByCat.rows.map((r) => ({ category: r.category, total: num(r.total), count: r.n })),
    byHour: hours,
    days: days(),
    topProducts: topProducts.rows.map((r) => ({ name: r.name, qty: r.qty, qtyUnit: r.qty_unit ?? 1, revenue: num(r.revenue), cogs: num(r.cogs) })),
    byEmployee: employees(),
  };
}

/** Отдельные продажи бара по часам */
function hourSales(db: Db, w: ReturnType<typeof where>, withTz: unknown[], tzIdx: number) {
  return db.query(
    `SELECT EXTRACT(HOUR FROM s.created_at AT TIME ZONE $${tzIdx})::int AS h,
            COALESCE(SUM(s.total), 0)::bigint AS revenue
     FROM sales s ${salesJoins()}
     WHERE ${SETTLED_SALES} AND ${saleStandalone()} AND ${w.sales} GROUP BY 1`,
    withTz,
  );
}

/** Топ-10 товаров и блюд */
function topSold(db: Db, w: ReturnType<typeof where>, p2: unknown[]) {
  return db.query(
    `SELECT si.product_name AS name, SUM(si.qty)::int AS qty, MAX(si.qty_unit)::int AS qty_unit,
            COALESCE(SUM(si.amount), 0)::bigint AS revenue,
            COALESCE(ROUND(SUM(si.qty::numeric * si.unit_cost / si.qty_unit)), 0)::bigint AS cogs
     FROM sale_items si JOIN sales s ON s.id = si.sale_id
     ${salesJoins()}
     WHERE ${SETTLED_SALES} AND ${w.sales}
     GROUP BY si.product_name ORDER BY revenue DESC LIMIT 10`,
    p2,
  );
}

/** Пульт: прибыль, кассы, выручка по часам и топ товаров. Остальные срезы пустые, чтобы форма ответа не менялась. */
async function briefReport(db: Db, f: ReportFilter) {
  const w = where(f);
  const p2 = w.params.slice(0, f.kind === 'shift' ? 1 : 2);
  const tzIdx = p2.length + 1;
  const withTz = [...p2, config.businessTimezone];
  const [core, byHourSales, topProducts] = await Promise.all([coreNumbers(db, f), hourSales(db, w, withTz, tzIdx), topSold(db, w, p2)]);
  const { b, hours } = builder(f, { days: false });
  await partSlices(db, f, b, core, true);
  for (const r of byHourSales.rows) b.hour(r.h).revenue += num(r.revenue);
  return {
    ...b.top,
    kpi: kpiOf(core, b),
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
    directions: directionsOf(core, b),
    expensesByCategory: [],
    byHour: hours,
    days: [],
    topProducts: topProducts.rows.map((r) => ({ name: r.name, qty: r.qty, qtyUnit: r.qty_unit ?? 1, revenue: num(r.revenue), cogs: num(r.cogs) })),
    byEmployee: [],
  };
}
