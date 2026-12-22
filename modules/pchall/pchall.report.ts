import { num, type ReportPart } from '@hub/kit';

/** Деньги зала по моментам: сессия без части с баланса — когда закончилась, пополнение — когда приняли, возврат — минус */
const MONEY = `SELECT pc.ended_at AS at, (pc.amount - pc.balance) AS amount FROM pc_sessions pc WHERE pc.ended_at >= $1 AND pc.ended_at < $2
  UNION ALL SELECT tu.at, CASE WHEN tu.kind = 'refund' THEN -tu.amount ELSE tu.amount END FROM pc_topups tu WHERE tu.at >= $1 AND tu.at < $2`;

/**
 * ПК-зал: деньги, принятые кассой приложения на компьютерах зала. У приложения свои смены — в отчёт смены
 * сайта его деньги не входят; в кассу отчёта за период — отдельной строкой (мимо журнала оплат сайта).
 */
export const pchallReport: ReportPart = {
  module: 'pchall',
  directChannel: 'pcHall',
  // Касса прислала сессии или пополнения — деньги в шапке и на пульте пересчитываются (учебник, глава 37)
  stamps: ['(SELECT COALESCE(MAX(id), 0) FROM pc_sessions)', '(SELECT COALESCE(MAX(id), 0) FROM pc_topups)'],

  async numbers(db, f) {
    if (f.kind === 'shift') {
      return { fields: { pcSessionsCount: 0, pcMinutes: 0, pcRevenue: 0 }, revenue: 0, discounts: 0, cogs: 0, checks: 0, direct: { channel: 'pcHall', cash: 0, card: 0 } };
    }
    // Деньги гостя считаются в день, когда касса приложения их приняла: пополнение баланса — сразу,
    // а часть сессии, оплаченная с баланса, второй раз в выручку не идёт. Возврат остатка — минус.
    const { rows } = await db.query(
      `SELECT s.n, s.minutes, (s.paid + t.paid)::int AS checks, (s.amount + t.amount)::bigint AS amount, (s.cash + t.cash)::bigint AS cash, (s.card + t.card)::bigint AS card
       FROM (SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE pc.amount > pc.balance) AS paid, COALESCE(SUM(pc.minutes), 0)::int AS minutes, COALESCE(SUM(pc.amount - pc.balance), 0) AS amount,
                    COALESCE(SUM(pc.cash), 0) AS cash, COALESCE(SUM(pc.card), 0) AS card
             FROM pc_sessions pc WHERE pc.ended_at >= $1 AND pc.ended_at < $2) s,
            (SELECT COUNT(*) FILTER (WHERE tu.kind <> 'refund') AS paid, COALESCE(SUM(CASE WHEN tu.kind = 'refund' THEN -tu.amount ELSE tu.amount END), 0) AS amount,
                    COALESCE(SUM(CASE WHEN tu.kind = 'refund' THEN -tu.cash ELSE tu.cash END), 0) AS cash,
                    COALESCE(SUM(CASE WHEN tu.kind = 'refund' THEN -tu.card ELSE tu.card END), 0) AS card
             FROM pc_topups tu WHERE tu.at >= $1 AND tu.at < $2) t`,
      [f.from, f.to],
    );
    const r = rows[0];
    const pcRevenue = num(r.amount);
    return {
      fields: { pcSessionsCount: r.n, pcMinutes: r.minutes, pcRevenue },
      revenue: pcRevenue,
      discounts: 0,
      cogs: 0,
      // Чек — каждый приём денег: сессия с доплатой или пополнение. Без них средний чек клуба делил всю выручку на чеки бара
      checks: r.checks,
      direct: { channel: 'pcHall', cash: num(r.cash), card: num(r.card) },
    };
  },

  /** Выручка зала по часам и дням — те же деньги и в тот же момент, что в numbers: сумма часов равна выручке зала */
  async report(db, f, b, { withTz, tzIdx, brief }) {
    if (f.kind === 'shift') return;
    const byHour = await db.query(
      `SELECT EXTRACT(HOUR FROM m.at AT TIME ZONE $${tzIdx})::int AS h, COALESCE(SUM(m.amount), 0)::bigint AS revenue
       FROM (${MONEY}) m GROUP BY 1`,
      withTz,
    );
    for (const r of byHour.rows) b.hour(r.h).revenue += num(r.revenue);
    if (brief) return;
    const byDay = await db.query(
      `SELECT (m.at AT TIME ZONE $${tzIdx})::date::text AS day, COALESCE(SUM(m.amount), 0)::bigint AS revenue
       FROM (${MONEY}) m GROUP BY 1 ORDER BY 1`,
      withTz,
    );
    for (const r of byDay.rows) {
      const d = b.day(r.day);
      d.revenue = Number(d.revenue) + num(r.revenue);
    }
  },

  /** «Только что» на пульте: завершённые сессии и пополнения. Суммы зала видит тот, кому открыты отчёты */
  activity({ on, can, since }) {
    if (!on('pchall') || !can('reports.view')) return [];
    return [
      `SELECT 'pc_close' AS kind, pc.ended_at AS at, pc.pc_name AS place, NULLIF(pc.customer_name, '') AS client, pc.minutes,
              pc.amount::bigint AS amount, CASE WHEN pc.balance > 0 THEN 'balance' WHEN pc.card > 0 AND pc.cash = 0 THEN 'card' ELSE 'cash' END AS method,
              NULLIF(pc.operator, '') AS by
       FROM pc_sessions pc WHERE pc.ended_at > ${since}`,
      `SELECT CASE WHEN tu.kind = 'refund' THEN 'pc_refund' ELSE 'pc_topup' END, tu.at, NULL::text, NULLIF(tu.guest_name, ''), NULL::int,
              tu.amount::bigint, CASE WHEN tu.card > 0 AND tu.cash = 0 THEN 'card' ELSE 'cash' END, NULLIF(tu.operator, '')
       FROM pc_topups tu WHERE tu.at > ${since}`,
    ];
  },
};
