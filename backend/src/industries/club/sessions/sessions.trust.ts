import { businessTz, countByCustomer, offpeakSql, type TrustSource } from '../../../core/trust/index.js';

/** Баллы доверия за игру в клубе: оплаченные сессии без долга, часы, длинные и непиковые сессии, регулярность */
export const sessionsTrust: TrustSource = {
  module: 'stations',
  rules: [
    { key: 'session_paid', label: 'Оплаченная сессия без долга', unit: 'сессия', weight: 2 },
    { key: 'session_hours', label: 'Оплаченное игровое время', unit: 'час', weight: 1, hint: 'Целые часы по всем оплаченным сессиям' },
    { key: 'session_long', label: 'Длинная сессия оплачена', unit: 'сессия', weight: 5, hint: 'Порог длинной сессии — в настройках' },
    { key: 'session_offpeak', label: 'Игра в непиковые часы', unit: 'сессия', weight: 2, hint: 'Часы задаются в настройках' },
    { key: 'visit_weeks', label: 'Регулярность: неделя с визитом', unit: 'неделя', weight: 3 },
  ],
  count(db, ids, cfg) {
    const paid = `debt_amount = 0 AND (COALESCE(amount_final, amount, 0) > 0 OR payment_method = 'membership')`;
    return countByCustomer(
      db,
      `SELECT customer_id,
              COUNT(*) FILTER (WHERE ${paid})::int AS session_paid,
              (COALESCE(SUM(minutes) FILTER (WHERE ${paid}), 0) / 60)::int AS session_hours,
              COUNT(*) FILTER (WHERE ${paid} AND minutes >= $3::int)::int AS session_long,
              COUNT(*) FILTER (WHERE ${paid} AND ${offpeakSql('started_at', cfg, '$2::text')})::int AS session_offpeak,
              COUNT(DISTINCT date_trunc('week', started_at AT TIME ZONE $2::text))::int AS visit_weeks
       FROM sessions WHERE customer_id = ANY($1::int[]) AND status = 'closed'
       GROUP BY customer_id`,
      ids,
      [businessTz(), cfg.longSessionMin],
    );
  },
};
