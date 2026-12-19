import { num } from '../../core/lib/db.js';
import type { ReportPart } from '../../core/reports/index.js';

/**
 * ПК-зал: деньги, принятые кассой приложения на компьютерах зала. У приложения свои смены — в отчёт смены
 * сайта его деньги не входят; в кассу отчёта за период — отдельной строкой (мимо журнала оплат сайта).
 */
export const pchallReport: ReportPart = {
  module: 'pchall',
  directChannel: 'pcHall',

  async numbers(db, f) {
    if (f.kind === 'shift') {
      return { fields: { pcSessionsCount: 0, pcMinutes: 0, pcRevenue: 0 }, revenue: 0, discounts: 0, cogs: 0, checks: 0, direct: { channel: 'pcHall', cash: 0, card: 0 } };
    }
    // Деньги гостя считаются в день, когда касса приложения их приняла: пополнение баланса — сразу,
    // а часть сессии, оплаченная с баланса, второй раз в выручку не идёт. Возврат остатка — минус.
    const { rows } = await db.query(
      `SELECT s.n, s.minutes, (s.amount + t.amount)::bigint AS amount, (s.cash + t.cash)::bigint AS cash, (s.card + t.card)::bigint AS card
       FROM (SELECT COUNT(*)::int AS n, COALESCE(SUM(pc.minutes), 0)::int AS minutes, COALESCE(SUM(pc.amount - pc.balance), 0) AS amount,
                    COALESCE(SUM(pc.cash), 0) AS cash, COALESCE(SUM(pc.card), 0) AS card
             FROM pc_sessions pc WHERE pc.ended_at >= $1 AND pc.ended_at < $2) s,
            (SELECT COALESCE(SUM(CASE WHEN tu.kind = 'refund' THEN -tu.amount ELSE tu.amount END), 0) AS amount,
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
      checks: 0,
      direct: { channel: 'pcHall', cash: num(r.cash), card: num(r.card) },
    };
  },
};
