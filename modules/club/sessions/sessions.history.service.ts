import { type AuthUser, can, config, likeContains, num, query, todayInBusinessTz } from '@hub/kit';
import type { HistoryQuery } from './sessions.history.schema.js';
import { sessionHistoryView } from './sessions.service.js';
import type { SessionPage } from './sessions.types.js';

/** История сессий: страница, поиск и фильтры. «Показать ещё» растит limit — больше 200 строк за раз не отдаём */
export async function sessionHistory(q: HistoryQuery, user: AuthUser): Promise<SessionPage> {
  let from = q.from ?? null;
  let to = q.to ?? null;
  const stationId = q.stationId ?? null;
  const search = q.q?.trim() ?? '';
  const method = q.method ?? '';
  const status = q.status ?? '';
  const shiftId = q.shiftId ?? null;
  const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
  const offset = Math.max(q.offset ?? 0, 0);

  const conditions: string[] = [`se.status <> 'active'`];
  const params: unknown[] = [];
  const p = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };

  // Без права на отчёты — сегодняшний день клуба и смены, где работал сам (открытая смена идёт и через полночь)
  if (!can(user, 'reports.view')) {
    from = null;
    to = null;
    conditions.push(
      `((se.started_at AT TIME ZONE ${p(config.businessTimezone)})::date = ${p(todayInBusinessTz())}::date
        OR se.shift_id IN (SELECT id FROM shifts WHERE status = 'open' OR opened_by = ${p(user.id)} OR closed_by = ${p(user.id)}))`,
    );
  }
  if (from) conditions.push(`se.started_at >= ${p(from)}::timestamptz`);
  if (to) conditions.push(`se.started_at < ${p(to)}::timestamptz`);
  if (stationId) conditions.push(`se.station_id = ${p(stationId)}`);
  if (shiftId) conditions.push(`se.shift_id = ${p(shiftId)}`);
  if (status === 'closed' || status === 'cancelled') conditions.push(`se.status = ${p(status)}`);
  if (method) {
    if (method === 'card') conditions.push(`se.payment_method IN ('card', 'transfer')`);
    else conditions.push(`se.payment_method = ${p(method)}`);
  }
  if (search) {
    const like = p(likeContains(search));
    const esc = `ESCAPE '\\'`;
    conditions.push(
      `(LOWER(st.name) LIKE ${like} ${esc} OR LOWER(COALESCE(u2.full_name, '') || ' ' || COALESCE(u2.username, '')) LIKE ${like} ${esc}
        OR LOWER(COALESCE(u1.full_name, '') || ' ' || COALESCE(u1.username, '')) LIKE ${like} ${esc}
        OR LOWER(COALESCE(c.name, se.customer_name)) LIKE ${like} ${esc} OR CAST(se.id AS TEXT) = ${p(search.replace('#', ''))})`,
    );
  }
  const where = conditions.join(' AND ');
  const baseFrom = `FROM sessions se
     JOIN stations st ON st.id = se.station_id
     LEFT JOIN users u1 ON u1.id = se.opened_by
     LEFT JOIN users u2 ON u2.id = se.closed_by
     LEFT JOIN customers c ON c.id = se.customer_id
     WHERE ${where}`;

  const [rows, total] = await Promise.all([
    query(
      `SELECT se.*, st.name AS station_name, st.zone AS station_zone,
              COALESCE(NULLIF(u1.full_name, ''), u1.username) AS opened_by_name,
              COALESCE(NULLIF(u2.full_name, ''), u2.username) AS closed_by_name,
              c.name AS customer_display
       ${baseFrom}
       ORDER BY se.started_at DESC
       LIMIT ${p(limit)} OFFSET ${p(offset)}`,
      params,
    ),
    query<{ n: number; sum: string }>(
      `SELECT COUNT(*)::int AS n,
              COALESCE(SUM(COALESCE(se.total_due, se.amount_final)) FILTER (WHERE se.status = 'closed'), 0)::bigint AS sum
       ${baseFrom}`,
      params.slice(0, params.length - 2),
    ),
  ]);
  return {
    rows: rows.rows.map(sessionHistoryView),
    total: total.rows[0].n,
    sum: num(total.rows[0].sum),
    limit,
    offset,
  };
}
