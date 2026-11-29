import type { Db } from '../lib/db.js';
import { num } from '../lib/db.js';
import { emptyChannel, where, SETTLED_SALES, type CoreNumbers, type ReportFilter } from './reports.filter.js';
import { partChannels, paymentLines, reportParts } from './reports.parts.js';

/** source оплаты → строка кассы отрасли (SQL CASE по подключённым частям); NULL — оплата ядра */
function channelCase(): string {
  // Строки с условием — раньше строк того же source без условия
  const lines = [...paymentLines()].sort((a, b) => Number(!a.when) - Number(!b.when));
  if (!lines.length) return 'NULL::text';
  const q = (v: string) => `'${v.replace(/'/g, "''")}'`;
  return `CASE ${lines.map((l) => `WHEN p.source = ${q(l.source)}${l.when ? ` AND (${l.when})` : ''} THEN ${q(l.channel)}`).join(' ')} END`;
}

/** Основные цифры: выручка, прибыль, кассы по каналам. Ядро — бар, расходы, касса; отрасли — своими частями */
export async function coreNumbers(db: Db, f: ReportFilter): Promise<CoreNumbers> {
  const w = where(f);
  const p2 = w.params.slice(0, f.kind === 'shift' ? 1 : 2);
  const [bar, cogs, pays, exps, rets] = await Promise.all([
    // Сумма бара — по чекам (sales.total); JOIN с sessions 1:1, позиции не участвуют
    db.query(
      `SELECT COUNT(*)::int AS n,
              COUNT(*) FILTER (WHERE s.session_id IS NULL)::int AS standalone_n,
              COALESCE(SUM(s.total), 0)::bigint AS total
       FROM sales s LEFT JOIN sessions se ON se.id = s.session_id
       WHERE ${SETTLED_SALES} AND s.stay_id IS NULL AND ${w.sales}`,
      p2,
    ),
    db.query(
      `SELECT COALESCE(ROUND(SUM(si.qty::numeric * si.unit_cost / si.qty_unit)), 0)::bigint AS cogs
       FROM sale_items si JOIN sales s ON s.id = si.sale_id
       LEFT JOIN sessions se ON se.id = s.session_id
       WHERE ${SETTLED_SALES} AND ${w.sales}`,
      p2,
    ),
    db.query(
      `SELECT CASE WHEN p.method = 'cash' THEN 'cash' ELSE 'card' END AS ch,
              ${channelCase()} AS channel, p.source, p.kind, COALESCE(SUM(p.amount), 0)::bigint AS total
       FROM payments p WHERE p.voided_at IS NULL AND ${w.payments}
       GROUP BY 1, 2, 3, 4`,
      p2,
    ),
    db.query(
      `SELECT e.payment_method AS ch, COALESCE(SUM(e.amount), 0)::bigint AS total
       FROM expenses e WHERE e.deleted_at IS NULL AND ${w.expenses}
       GROUP BY 1`,
      p2,
    ),
    // Возвраты — в день (смену) возврата: уменьшают продажи и себестоимость (товар вернулся на полку)
    db.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(r.total), 0)::bigint AS total, COALESCE(SUM(r.cost), 0)::bigint AS cost
       FROM sale_returns r WHERE ${w.returns}`,
      p2,
    ),
  ]);
  const paidBy = new Map<string, number>();
  for (const r of pays.rows) paidBy.set(r.source, (paidBy.get(r.source) ?? 0) + num(r.total));
  const ctx = { paid: (source: string) => paidBy.get(source) ?? 0 };
  const partNums = await Promise.all(reportParts().flatMap((p) => (p.numbers ? [p.numbers(db, f, ctx)] : [])));

  const returns = num(rets.rows[0].total);
  const barRevenue = num(bar.rows[0].total) - returns;
  const parts: Record<string, number> = {};
  let partsRevenue = 0;
  let discounts = 0;
  let partsCogs = 0;
  let partsChecks = 0;
  for (const n of partNums) {
    Object.assign(parts, n.fields);
    partsRevenue += n.revenue;
    discounts += n.discounts;
    partsCogs += n.cogs;
    partsChecks += n.checks;
  }
  const grossRevenue = partsRevenue + barRevenue;
  const revenue = grossRevenue - discounts;
  // Себестоимость: проданные товары и блюда, минус возвраты, плюс себестоимость отраслей (материалы салона)
  const cogsTotal = num(cogs.rows[0].cogs) - num(rets.rows[0].cost) + partsCogs;

  const channels = partChannels();
  const inside = new Set(paymentLines().filter((l) => l.refundsInside).map((l) => l.channel));
  const cash = emptyChannel(channels);
  const card = emptyChannel(channels);
  for (const r of pays.rows) {
    const ch = r.ch === 'cash' ? cash : card;
    const v = num(r.total);
    if (r.channel && inside.has(r.channel)) ch[r.channel] += v; // возврат переплаты — в своей строке, со знаком минус
    else if (r.kind === 'refund') ch.refunds += v; // отрицательное число
    else if (r.channel) ch[r.channel] += v;
    else if (r.source === 'sale') ch.bar += v;
    else if (r.source === 'debt') ch.debtRepayments += v;
  }
  for (const r of exps.rows) (r.ch === 'cash' ? cash : card).expenses = num(r.total);
  for (const n of partNums) {
    if (!n.direct) continue;
    cash[n.direct.channel] += n.direct.cash;
    card[n.direct.channel] += n.direct.card;
  }
  for (const ch of [cash, card]) {
    ch.totalIn = Object.entries(ch).reduce((sum, [k, v]) => (k === 'totalIn' || k === 'expenses' || k === 'net' ? sum : sum + v), 0);
    ch.net = ch.totalIn - ch.expenses;
  }
  const expenses = cash.expenses + card.expenses;
  const netProfit = revenue - cogsTotal - expenses;
  const standaloneSalesCount = bar.rows[0].standalone_n;

  return {
    barRevenue,
    barSalesCount: bar.rows[0].n,
    standaloneSalesCount,
    returns,
    returnsCount: rets.rows[0].n,
    discounts,
    grossRevenue,
    revenue,
    cogs: cogsTotal,
    expenses,
    netProfit,
    profitabilityPct: revenue > 0 ? Math.round((netProfit / revenue) * 1000) / 10 : 0,
    checksCount: standaloneSalesCount + partsChecks,
    parts,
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
