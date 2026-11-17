import type { Db } from '../../core/db.js';
import { num } from '../../core/db.js';
import { emptyChannel, where, SETTLED_SALES, type CoreNumbers, type ReportFilter } from './reports.filter.js';

/** Основные цифры: выручка, прибыль, кассы по каналам */
export async function coreNumbers(db: Db, f: ReportFilter): Promise<CoreNumbers> {
  const w = where(f);
  const [sess, bar, cogs, pays, exps, vis, rets, stays, pc] = await Promise.all([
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
       WHERE ${SETTLED_SALES} AND s.stay_id IS NULL AND ${w.sales}`,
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
      `SELECT CASE WHEN p.method = 'cash' THEN 'cash' ELSE 'card' END AS ch,
              -- Предоплаты: гостиница до выезда и абонементы (в выручку — когда минуты сыграны)
              CASE WHEN (p.source = 'stay' AND p.sale_id IS NULL) OR p.source = 'membership' THEN 'prepaid' ELSE p.source END AS source,
              p.kind, COALESCE(SUM(p.amount), 0)::bigint AS total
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
              COALESCE(SUM(v.discount_amount), 0)::bigint AS disc,
              COALESCE(SUM(v.materials_cost), 0)::bigint AS materials
       FROM visits v WHERE ${w.visits}`,
      w.params.slice(0, f.kind === 'shift' ? 1 : 2),
    ),
    // Возвраты — в день (смену) возврата: уменьшают продажи и себестоимость (товар вернулся на полку)
    db.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(r.total), 0)::bigint AS total, COALESCE(SUM(r.cost), 0)::bigint AS cost
       FROM sale_returns r WHERE ${w.returns}`,
      w.params.slice(0, f.kind === 'shift' ? 1 : 2),
    ),
    db.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(st.total), 0)::bigint AS rooms
       FROM hotel_stays st WHERE ${w.stays}`,
      w.params.slice(0, f.kind === 'shift' ? 1 : 2),
    ),
    // ПК-зал: у приложения свои смены — в отчёт смены сайта его деньги не входят
    f.kind === 'shift'
      ? Promise.resolve({ rows: [{ n: 0, minutes: 0, amount: 0, cash: 0, card: 0 }] })
      : db.query(
          // Деньги гостя считаются в день, когда касса приложения их приняла: пополнение баланса — сразу,
          // а часть сессии, оплаченная с баланса, второй раз в выручку не идёт. Возврат остатка — минус.
          `SELECT s.n, s.minutes, (s.amount + t.amount)::bigint AS amount, (s.cash + t.cash)::bigint AS cash, (s.card + t.card)::bigint AS card
           FROM (SELECT COUNT(*)::int AS n, COALESCE(SUM(pc.minutes), 0)::int AS minutes, COALESCE(SUM(pc.amount - pc.balance), 0) AS amount,
                        COALESCE(SUM(pc.cash), 0) AS cash, COALESCE(SUM(pc.card), 0) AS card
                 FROM pc_sessions pc WHERE pc.ended_at >= $1 AND pc.ended_at < $2) s,
                (SELECT COALESCE(SUM(CASE WHEN tu.kind = 'refund' THEN -tu.amount ELSE tu.amount END), 0) AS amount,
                        COALESCE(SUM(CASE WHEN tu.kind = 'refund' THEN -tu.cash ELSE tu.cash END), 0) AS cash,
                        COALESCE(SUM(CASE WHEN tu.kind = 'refund' THEN -tu.card ELSE tu.card END), 0) AS card
                 FROM pc_topups tu WHERE tu.at >= $1 AND tu.at < $2) t`,
          w.params.slice(0, 2),
        ),
  ]);

  const s = sess.rows[0];
  const timeRevenue = num(s.time_rev);
  const returns = num(rets.rows[0].total);
  const barRevenue = num(bar.rows[0].total) - returns;
  const servicesRevenue = num(vis.rows[0].services);
  const roomsRevenue = num(stays.rows[0].rooms);
  const discounts = num(s.disc) + num(vis.rows[0].disc);
  // Взносы за турниры — по платежам (возвраты взносов вычитаются)
  const tournamentRevenue = pays.rows.filter((r) => r.source === 'tournament').reduce((sum, r) => sum + num(r.total), 0);
  // Обучение — по оплатам в кассу (возвраты переплаты вычитаются): месяц оплачивают вперёд, начисление — не деньги
  const tuitionRevenue = pays.rows.filter((r) => r.source === 'tuition').reduce((sum, r) => sum + num(r.total), 0);
  const pcRow = pc.rows[0];
  const pcRevenue = num(pcRow.amount);
  const grossRevenue = timeRevenue + barRevenue + servicesRevenue + roomsRevenue + tournamentRevenue + tuitionRevenue + pcRevenue;
  const revenue = grossRevenue - discounts;
  // Себестоимость: проданные товары и блюда, минус возвраты, плюс материалы услуг салона
  const cogsTotal = num(cogs.rows[0].cogs) - num(rets.rows[0].cost) + num(vis.rows[0].materials);

  const cash = emptyChannel();
  const card = emptyChannel();
  for (const r of pays.rows) {
    const ch = r.ch === 'cash' ? cash : card;
    const v = num(r.total);
    if (r.source === 'tuition') ch.tuition += v; // возврат переплаты — тоже здесь, со знаком минус
    else if (r.kind === 'refund') ch.refunds += v; // отрицательное число
    else if (r.source === 'session') ch.sessions += v;
    else if (r.source === 'visit') ch.services += v;
    else if (r.source === 'prepaid') ch.prepaid += v;
    else if (r.source === 'stay') ch.rooms += v;
    else if (r.source === 'tournament') ch.tournaments += v;
    else if (r.source === 'tip') ch.tips += v;
    else if (r.source === 'sale') ch.bar += v;
    else if (r.source === 'debt') ch.debtRepayments += v;
  }
  for (const r of exps.rows) (r.ch === 'cash' ? cash : card).expenses = num(r.total);
  cash.pcHall = num(pcRow.cash);
  card.pcHall = num(pcRow.card);
  for (const ch of [cash, card]) {
    ch.totalIn = ch.sessions + ch.services + ch.bar + ch.rooms + ch.prepaid + ch.tournaments + ch.tuition + ch.tips + ch.pcHall + ch.debtRepayments + ch.refunds;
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
    staysCount: stays.rows[0].n,
    roomsRevenue,
    tournamentRevenue,
    tuitionRevenue,
    pcSessionsCount: pcRow.n,
    pcMinutes: pcRow.minutes,
    pcRevenue,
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
