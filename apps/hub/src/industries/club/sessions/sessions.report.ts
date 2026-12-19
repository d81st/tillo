import type { Db } from '../../../core/lib/db.js';
import { num } from '../../../core/lib/db.js';
import { periodCond, periodParams, type ReportFilter, type ReportPart } from '../../../core/reports/index.js';
import { stationPulse } from '../stations/index.js';

/** Закрытые сессии периода или смены (se) */
const closed = (f: ReportFilter) => periodCond(f, { done: `se.status = 'closed'`, shift: 'se.shift_id', at: 'se.ended_at' });

/** Отчёт клуба: время за точками — выручка, часы, точки, зоны, скидки, сотрудники; живые точки в шапке */
export const sessionsReport: ReportPart = {
  module: 'stations',
  payments: [{ source: 'session', channel: 'sessions' }],
  // Бар на столе: считается при закрытии сессии и в её смену, это часть чека сессии
  sales: {
    type: 'session',
    join: `LEFT JOIN sessions se ON s.ref_type = 'session' AND se.id = s.ref_id`,
    at: 'se.ended_at',
    shift: 'se.shift_id',
    label: '(SELECT st.name FROM stations st WHERE st.id = se.station_id)',
    inCheck: true,
  },
  headline: ['sessionsCount'],
  stamps: [`(SELECT COALESCE(MAX(EXTRACT(EPOCH FROM ended_at))::bigint, 0) FROM sessions)`],

  async numbers(db, f) {
    const { rows } = await db.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(se.minutes), 0)::int AS minutes,
              COALESCE(SUM(se.amount_final), 0)::bigint AS time_rev,
              COALESCE(SUM(se.discount_amount), 0)::bigint AS disc
       FROM sessions se WHERE ${closed(f)}`,
      periodParams(f),
    );
    const s = rows[0];
    const timeRevenue = num(s.time_rev);
    return {
      fields: { sessionsCount: s.n, totalMinutes: s.minutes, timeRevenue },
      revenue: timeRevenue,
      discounts: num(s.disc),
      cogs: 0,
      checks: s.n,
    };
  },

  async report(db, f, b, { p2, withTz, tzIdx, brief, numbers }) {
    const w = closed(f);
    b.keys('hour', ['sessions']);
    b.keys('day', ['sessionsCount', 'totalMinutes']);
    b.keys('employee', ['sessions']);
    const sessionsCount = numbers.sessionsCount ?? 0;
    const totalMinutes = numbers.totalMinutes ?? 0;
    Object.assign(b.kpi, {
      sessionsCount,
      totalMinutes,
      avgSessionMinutes: sessionsCount > 0 ? Math.round(totalMinutes / sessionsCount) : 0,
      occupancyPct: 0,
    });
    const byHour = await db.query(
      `SELECT EXTRACT(HOUR FROM se.ended_at AT TIME ZONE $${tzIdx})::int AS h,
              COALESCE(SUM(COALESCE(se.total_due, se.amount_final)), 0)::bigint AS revenue, COUNT(*)::int AS n
       FROM sessions se WHERE ${w} GROUP BY 1`,
      withTz,
    );
    for (const r of byHour.rows) {
      const h = b.hour(r.h);
      h.revenue += num(r.revenue);
      h.sessions += r.n;
    }
    if (brief) {
      b.directions.byZone = [];
      Object.assign(b.top, { byStation: [], discountReasons: [] });
      return;
    }
    const [byZone, byStation, byDay, reasons, byEmployee, stations] = await Promise.all([
      db.query(
        `SELECT st.zone, COUNT(*)::int AS n, COALESCE(SUM(se.minutes), 0)::int AS minutes,
                COALESCE(SUM(se.amount_final), 0)::bigint AS revenue
         FROM sessions se JOIN stations st ON st.id = se.station_id
         WHERE ${w} GROUP BY st.zone ORDER BY revenue DESC`,
        p2,
      ),
      db.query(
        `SELECT st.id, st.name, st.zone, COUNT(*)::int AS n, COALESCE(SUM(se.minutes), 0)::int AS minutes,
                COALESCE(SUM(se.amount_final), 0)::bigint AS revenue
         FROM sessions se JOIN stations st ON st.id = se.station_id
         WHERE ${w} GROUP BY st.id, st.name, st.zone ORDER BY revenue DESC`,
        p2,
      ),
      db.query(
        `SELECT (se.ended_at AT TIME ZONE $${tzIdx})::date::text AS day, COUNT(*)::int AS n,
                COALESCE(SUM(se.minutes), 0)::int AS minutes,
                COALESCE(SUM(se.amount_final), 0)::bigint AS time_rev,
                COALESCE(SUM(se.discount_amount), 0)::bigint AS disc
         FROM sessions se WHERE ${w} GROUP BY 1 ORDER BY 1`,
        withTz,
      ),
      db.query(
        `SELECT se.discount_reason AS reason, COUNT(*)::int AS n, COALESCE(SUM(se.discount_amount), 0)::bigint AS total
         FROM sessions se WHERE ${w} AND se.discount_amount > 0
         GROUP BY se.discount_reason ORDER BY total DESC`,
        p2,
      ),
      db.query(
        `SELECT se.closed_by AS uid, COALESCE(NULLIF(u.full_name, ''), u.username) AS name,
                COUNT(*)::int AS n, COALESCE(SUM(COALESCE(se.total_due, se.amount_final)), 0)::bigint AS revenue,
                COALESCE(SUM(se.discount_amount), 0)::bigint AS disc
         FROM sessions se LEFT JOIN users u ON u.id = se.closed_by
         WHERE ${w} GROUP BY se.closed_by, u.full_name, u.username`,
        p2,
      ),
      db.query(`SELECT COUNT(*)::int AS n FROM stations WHERE is_active`),
    ]);
    for (const r of byDay.rows) {
      const d = b.day(r.day);
      d.sessionsCount = Number(d.sessionsCount) + r.n;
      d.totalMinutes = Number(d.totalMinutes) + r.minutes;
      d.revenue = Number(d.revenue) + num(r.time_rev);
      d.discounts = Number(d.discounts) + num(r.disc);
    }
    for (const r of byEmployee.rows) {
      if (r.uid === null) continue;
      const e = b.employee(r.uid, r.name);
      e.sessions = Number(e.sessions) + r.n;
      e.revenue = Number(e.revenue) + num(r.revenue);
      e.discounts = Number(e.discounts) + num(r.disc);
      b.checks(r.uid, r.n);
    }
    // Загрузка зала: наиграно минут из возможных (точки × минуты периода, не дальше текущего момента)
    const periodMinutes = Math.max(1, Math.round((Math.min(f.to.getTime(), Date.now()) - f.from.getTime()) / 60000));
    const n = stations.rows[0].n;
    b.kpi.occupancyPct = n > 0 ? Math.min(100, Math.round((totalMinutes / (n * periodMinutes)) * 1000) / 10) : 0;
    b.directions.byZone = byZone.rows.map((r) => ({ zone: r.zone as string, sessionsCount: r.n, totalMinutes: r.minutes, revenue: num(r.revenue) }));
    b.top.byStation = byStation.rows.map((r) => ({
      stationId: r.id,
      name: r.name,
      zone: r.zone,
      sessionsCount: r.n,
      totalMinutes: r.minutes,
      revenue: num(r.revenue),
    }));
    b.top.discountReasons = reasons.rows.map((r) => ({ reason: r.reason || 'Без причины', count: r.n, total: num(r.total) }));
  },

  summary: {
    modules: ['stations'],
    empty: { stations: { total: 0, busy: 0, timeUp: 0, paused: 0 }, timeUpSessions: [] },
    load: async () => {
      const pulse = await stationPulse();
      return { stations: pulse.stations, timeUpSessions: pulse.timeUpSessions };
    },
  },

  async shift(db: Db, shiftId: number) {
    const [active, byStation, byStaff] = await Promise.all([
      db.query(`SELECT COUNT(*)::int AS n FROM sessions WHERE status = 'active'`),
      // Отчёт смены: сколько наиграно по точкам и кто открывал время (только закрытые сессии)
      db.query(
        `SELECT st.name, COUNT(*)::int AS n, COALESCE(SUM(se.minutes), 0)::int AS minutes,
                COALESCE(SUM(COALESCE(se.total_due, se.amount_final)), 0)::bigint AS total
         FROM sessions se JOIN stations st ON st.id = se.station_id
         WHERE se.shift_id = $1 AND se.status = 'closed'
         GROUP BY st.id, st.name ORDER BY total DESC, st.name`,
        [shiftId],
      ),
      db.query(
        `SELECT COALESCE(NULLIF(u.full_name, ''), u.username, '—') AS name, COUNT(*)::int AS n,
                COALESCE(SUM(se.minutes), 0)::int AS minutes,
                COALESCE(SUM(COALESCE(se.total_due, se.amount_final)), 0)::bigint AS total
         FROM sessions se LEFT JOIN users u ON u.id = se.opened_by
         WHERE se.shift_id = $1 AND se.status = 'closed'
         GROUP BY u.id, u.full_name, u.username ORDER BY total DESC`,
        [shiftId],
      ),
    ]);
    return {
      byStation: byStation.rows.map((r) => ({ name: r.name as string, sessions: r.n as number, minutes: r.minutes as number, total: num(r.total) })),
      byStaff: byStaff.rows.map((r) => ({ name: r.name as string, sessions: r.n as number, minutes: r.minutes as number, total: num(r.total) })),
      activeSessions: active.rows[0].n as number,
    };
  },

  activity({ on, who, since }) {
    if (!on('stations')) return [];
    return [
      `SELECT 'start' AS kind, se.started_at AS at, st.name AS place, COALESCE(NULLIF(se.customer_name, ''), c.name) AS client,
              se.planned_minutes AS minutes, NULL::bigint AS amount, NULL::text AS method, ${who} AS by
       FROM sessions se JOIN stations st ON st.id = se.station_id
       LEFT JOIN customers c ON c.id = se.customer_id LEFT JOIN users u ON u.id = se.opened_by
       WHERE se.started_at > ${since}`,
      `SELECT CASE WHEN se.status = 'cancelled' THEN 'cancel' ELSE 'close' END, se.ended_at, st.name,
              COALESCE(NULLIF(se.customer_name, ''), c.name), se.minutes, se.total_due, se.payment_method, ${who}
       FROM sessions se JOIN stations st ON st.id = se.station_id
       LEFT JOIN customers c ON c.id = se.customer_id LEFT JOIN users u ON u.id = se.closed_by
       WHERE se.status <> 'active' AND se.ended_at > ${since}`,
    ];
  },

  details: {
    async sessions(db, f, opts) {
      const params = periodParams(f);
      const conds = [closed(f)];
      if (opts.zone !== undefined) {
        params.push(opts.zone);
        conds.push(`st.zone = $${params.length}`);
      }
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
    },
    async discounts(db, f) {
      const { rows } = await db.query(
        `SELECT se.id, se.ended_at, se.discount_amount, se.discount_reason, st.name AS station_name,
                COALESCE(NULLIF(u.full_name, ''), u.username) AS user_name
         FROM sessions se JOIN stations st ON st.id = se.station_id LEFT JOIN users u ON u.id = se.closed_by
         WHERE ${closed(f)} AND se.discount_amount > 0 ORDER BY se.ended_at DESC LIMIT 300`,
        periodParams(f),
      );
      return rows.map((r) => ({
        id: r.id,
        at: r.ended_at,
        amount: -num(r.discount_amount),
        title: `${r.station_name} #${r.id} · ${r.discount_reason}`,
        subtitle: r.user_name ?? '',
      }));
    },
  },

  paymentRows: {
    joins: `LEFT JOIN sessions pse ON p.ref_type = 'session' AND pse.id = p.ref_id LEFT JOIN stations pst ON pst.id = pse.station_id`,
    select: `pse.id AS session_id, pst.name AS station_name`,
    title: (r) =>
      r.source !== 'session'
        ? null
        : r.kind === 'refund'
          ? `Возврат · ${r.station_name ?? 'сессия'} #${r.session_id}`
          : `${r.kind === 'prepaid' ? 'Предоплата' : 'Сессия'} #${r.session_id} · ${r.station_name ?? ''}`,
  },
};
