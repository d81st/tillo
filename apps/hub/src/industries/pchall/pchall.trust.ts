import { businessTz, countByCustomer, offpeakSql, type TrustSource } from '../../core/trust/index.js';

/** Баллы доверия за игру в ПК-зале: сессии из кассы зала (они оплачены сразу), часы, пополнения, регулярность */
export const pchallTrust: TrustSource = {
  module: 'pchall',
  rules: [
    { key: 'pc_session', label: 'Сессия в ПК-зале', unit: 'сессия', weight: 2 },
    { key: 'pc_hour', label: 'Время в ПК-зале', unit: 'час', weight: 1, hint: 'Целые часы по всем сессиям' },
    { key: 'pc_long', label: 'Длинная сессия в ПК-зале', unit: 'сессия', weight: 5, hint: 'Порог длинной сессии — в настройках' },
    { key: 'pc_offpeak', label: 'Игра в ПК-зале в непиковые часы', unit: 'сессия', weight: 2 },
    { key: 'pc_weeks', label: 'ПК-зал: неделя с визитом', unit: 'неделя', weight: 3 },
    { key: 'pc_topup', label: 'Пополнил баланс (предоплата)', unit: 'пополнение', weight: 3 },
  ],
  async count(db, ids, cfg) {
    const sessions = await countByCustomer(
      db,
      `SELECT customer_id,
              COUNT(*)::int AS pc_session,
              (COALESCE(SUM(minutes), 0) / 60)::int AS pc_hour,
              COUNT(*) FILTER (WHERE minutes >= $3::int)::int AS pc_long,
              COUNT(*) FILTER (WHERE ${offpeakSql('started_at', cfg, '$2::text')})::int AS pc_offpeak,
              COUNT(DISTINCT date_trunc('week', started_at AT TIME ZONE $2::text))::int AS pc_weeks
       FROM pc_sessions WHERE customer_id = ANY($1::int[]) AND minutes > 0 GROUP BY customer_id`,
      ids,
      [businessTz(), cfg.longSessionMin],
    );
    const topups = await countByCustomer(
      db,
      `SELECT g.customer_id, COUNT(*)::int AS pc_topup
       FROM pc_topups t JOIN pc_guests g ON g.id = t.guest_id
       WHERE g.customer_id = ANY($1::int[]) AND t.kind = 'topup' GROUP BY g.customer_id`,
      ids,
    );
    for (const [id, v] of topups) sessions.set(id, { ...(sessions.get(id) ?? {}), ...v });
    return sessions;
  },
};
