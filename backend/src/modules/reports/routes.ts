import { Router, type Request } from 'express';
import { config } from '../../config.js';
import { dueCustomersCount } from '../../lib/credit.js';
import { pool, query } from '../../db/pool.js';
import { HttpError, asyncHandler } from '../../middleware/errors.js';
import { authRequired, can, requirePerm } from '../../middleware/auth.js';
import { clubDayRange } from '../../lib/period.js';
import { getOpenShift } from '../../lib/shift.js';
import { getSettings } from '../../lib/settings.js';
import { todayInClubTz } from '../../lib/clock.js';
import { buildReport, coreNumbers, outstandingDebts, reportDetails, type ReportFilter } from './service.js';
import { loadShift, shiftFilter, shiftSummary } from '../shifts/service.js';
import { listStations } from '../stations/routes.js';
import type { ModuleKey } from '../../lib/modules.js';
import { bookingStats, upcomingBookings } from '../bookings/routes.js';

export const reportsRouter = Router();
reportsRouter.use(authRequired);

/** Фильтр отчёта из query: ?from&to (даты клуба) | ?shiftId=N | ?shift=current */
async function resolveFilter(req: Request): Promise<{ filter: ReportFilter; label: string }> {
  const q = req.query;
  if (q.shift === 'current' || q.shiftId) {
    let id = Number(q.shiftId);
    if (q.shift === 'current') {
      const open = await getOpenShift(pool);
      if (!open) throw new HttpError(404, 'Смена не открыта', 'NO_SHIFT');
      id = open.id;
    }
    const sh = await loadShift(pool, id);
    return { filter: shiftFilter(sh), label: `Смена #${sh.id}` };
  }
  const from = typeof q.from === 'string' ? q.from : todayInClubTz();
  const to = typeof q.to === 'string' ? q.to : from;
  const r = await clubDayRange(pool, from, to);
  return { filter: { kind: 'range', ...r }, label: from === to ? from : `${from} — ${to}` };
}

// Полный отчёт: KPI, кассы по каналам, долги, направления, срезы
reportsRouter.get(
  '/',
  requirePerm('reports.view'),
  asyncHandler(async (req, res) => {
    const { filter, label } = await resolveFilter(req);
    const brief = req.query.brief === '1';
    const report = await buildReport(pool, filter, { brief });
    // Пульту достаточно итогов и часов: сравнение с прошлыми периодами там не показывают
    if (brief) {
      res.json({ label, from: filter.from, to: filter.to, shiftId: filter.kind === 'shift' ? filter.shiftId : null, ...report, compare: null, history: null, bookings: null });
      return;
    }
    // Сравнение с предыдущим периодом той же длины (вчера, прошлая неделя, прошлый месяц)
    // и короткая история: несколько прошлых таких же периодов — для столбиков «как идёт торговля»
    let compare = null;
    let history: Array<{ from: Date; to: Date; revenue: number; netProfit: number; checks: number }> | null = null;
    if (filter.kind === 'range') {
      const len = filter.to.getTime() - filter.from.getTime();
      const days = Math.round(len / 86_400_000);
      const n = days <= 1 ? 7 : days <= 7 ? 4 : 6;
      const periods = Array.from({ length: n }, (_, i) => ({
        from: new Date(filter.from.getTime() - (n - 1 - i) * len),
        to: new Date(filter.to.getTime() - (n - 1 - i) * len),
      }));
      const nums = await Promise.all(periods.slice(0, -1).map((p) => coreNumbers(pool, { kind: 'range', ...p })));
      const checksOf = (c: { sessionsCount: number; visitsCount: number; standaloneSalesCount: number }) =>
        c.sessionsCount + c.visitsCount + c.standaloneSalesCount;
      history = periods.map((p, i) => {
        const c = i < nums.length ? nums[i] : null;
        return {
          ...p,
          revenue: c ? c.revenue : report.kpi.revenue,
          netProfit: c ? c.netProfit : report.kpi.netProfit,
          checks: c ? checksOf(c) : report.kpi.checksCount,
        };
      });
      const prev = nums[nums.length - 1];
      const prevChecks = checksOf(prev);
      const pct = (cur: number, was: number) => (was > 0 ? Math.round(((cur - was) / was) * 1000) / 10 : null);
      compare = {
        revenue: prev.revenue,
        netProfit: prev.netProfit,
        revenueDeltaPct: pct(report.kpi.revenue, prev.revenue),
        cashNet: prev.cash.net,
        cardNet: prev.card.net,
        expenses: prev.expenses,
        checks: prevChecks,
        avgCheck: prevChecks > 0 ? Math.round(prev.revenue / prevChecks) : 0,
      };
    }
    // Брони за период — только если модуль включён
    const mods = req.user!.modules;
    const bookings = mods.includes('stations') && mods.includes('bookings') ? await bookingStats(pool, filter.from, filter.to) : null;
    res.json({ label, from: filter.from, to: filter.to, shiftId: filter.kind === 'shift' ? filter.shiftId : null, ...report, compare, history, bookings });
  }),
);

// Детализация строки отчёта (раскрываемые строки)
reportsRouter.get(
  '/details',
  requirePerm('reports.view'),
  asyncHandler(async (req, res) => {
    const { filter } = await resolveFilter(req);
    const kind = String(req.query.kind ?? '');
    const pick = (k: string) => (typeof req.query[k] === 'string' ? (req.query[k] as string) : undefined);
    res.json(await reportDetails(pool, filter, kind, { method: pick('method'), source: pick('source'), category: pick('category'), zone: pick('zone') }));
  }),
);

/**
 * Сводка для шапки и пульта: занятость, смена, выручка смены, наличные в кассе,
 * сегодняшние KPI, долги, товары на исходе. Одни и те же формулы, что в отчётах.
 */
/**
 * Сводка для шапки и пульта. Считаем только включённые модули: клубу «только долги»
 * не нужны ни точки, ни смена, ни склад — и база их не трогает.
 * Серверного времени в теле нет (оно в заголовке X-Server-Now): тело не меняется,
 * пока не изменились данные, — и опрос получает короткий ответ 304.
 */
export async function buildSummary(canSeeMoney: boolean, modules: readonly ModuleKey[]) {
  const on = (m: ModuleKey) => modules.includes(m);
  const [stations, open, settings, lowStock] = await Promise.all([
    on('stations') ? listStations() : Promise.resolve([] as Awaited<ReturnType<typeof listStations>>),
    on('shifts') ? getOpenShift(pool) : Promise.resolve(null),
    getSettings(pool),
    on('bar')
      ? query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM products WHERE is_active AND track_stock AND stock_qty <= low_stock_threshold`)
      : Promise.resolve({ rows: [{ n: 0 }] }),
  ]);
  const active = stations.filter((s) => s.isActive);
  const busy = active.filter((s) => s.activeSession);
  const today = todayInClubTz();
  const range = await clubDayRange(pool, today, today);
  // Брони ближайших часов: что скоро начнётся и кто опаздывает
  const upcoming = on('stations') && on('bookings') ? await upcomingBookings(pool) : null;
  const [shift, todayNums, debts, dueCount, review] = await Promise.all([
    open ? shiftSummary(pool, open.id) : Promise.resolve(null),
    canSeeMoney ? coreNumbers(pool, { kind: 'range', ...range }) : Promise.resolve(null),
    // Модуль «Долги» выключен — долги не считаем (как и другие выключенные модули)
    on('debts') ? outstandingDebts(pool) : Promise.resolve({ total: 0, customers: 0, debts: 0 }),
    on('debts') ? dueCustomersCount(pool) : Promise.resolve(0),
    on('debts')
      ? query<{ n: number; total: string }>(
          `SELECT COUNT(*)::int AS n, COALESCE(SUM(amount), 0)::bigint AS total FROM payments
           WHERE source = 'debt' AND voided_at IS NULL AND review_status IN ('pending', 'disputed')`,
        )
      : Promise.resolve({ rows: [{ n: 0, total: '0' }] }),
  ]);
  return {
    club: { name: settings.name, openTime: settings.openTime, closeTime: settings.closeTime },
    stations: {
      total: active.length,
      busy: busy.length,
      timeUp: busy.filter((s) => s.activeSession?.timeUp).length,
      paused: busy.filter((s) => s.activeSession?.pausedAt).length,
    },
    timeUpSessions: busy
      .filter((s) => s.activeSession?.timeUp)
      .map((s) => ({ sessionId: s.activeSession!.id, stationId: s.id, stationName: s.name })),
    shift: shift
      ? {
          id: shift.id,
          openedAt: shift.openedAt,
          openedBy: shift.openedBy,
          revenue: shift.revenue,
          expectedCash: shift.expectedCash,
          cashIn: shift.cash.totalIn,
          cardIn: shift.card.totalIn,
          expenses: shift.expenses,
          // Сколько пунктов чек-листа открытия отмечено (только из тех, что сейчас заданы)
          checklist: {
            done: settings.checklistOpen.filter((i) => shift.checklist.open.includes(i)).length,
            total: settings.checklistOpen.length,
          },
        }
      : null,
    today: todayNums
      ? {
          revenue: todayNums.revenue,
          expenses: todayNums.expenses,
          netProfit: todayNums.netProfit,
          sessionsCount: todayNums.sessionsCount,
        }
      : null,
    debts: {
      total: debts.total,
      customers: debts.customers,
      dueCount,
      // Погашения, которые ждут утверждения владельцем
      unapprovedCount: review.rows[0].n,
      unapprovedTotal: Number(review.rows[0].total),
    },
    lowStock: lowStock.rows[0].n,
    bookings: upcoming ? { upcoming, late: upcoming.filter((b) => b.late).length } : null,
  };
}

/**
 * «Только что» на пульте: последние события клуба за 12 часов человеческим языком —
 * старты, оплаты, отмены, продажи бара, долги и расходы. Только по включённым модулям;
 * расходы — тем, кто видит отчёты или ведёт расходы.
 */
reportsRouter.get(
  '/activity',
  asyncHandler(async (req, res) => {
    const u = req.user!;
    const on = (m: ModuleKey) => u.modules.includes(m);
    const limit = Math.min(Math.max(Number(req.query.limit ?? 12) || 12, 1), 50);
    const who = `COALESCE(NULLIF(u.full_name, ''), u.username)`;
    const since = `now() - interval '12 hours'`;
    const parts: string[] = [];
    if (on('stations')) {
      parts.push(`SELECT 'start' AS kind, se.started_at AS at, st.name AS place, COALESCE(NULLIF(se.customer_name, ''), c.name) AS client,
                         se.planned_minutes AS minutes, NULL::bigint AS amount, NULL::text AS method, ${who} AS by
                  FROM sessions se JOIN stations st ON st.id = se.station_id
                  LEFT JOIN customers c ON c.id = se.customer_id LEFT JOIN users u ON u.id = se.opened_by
                  WHERE se.started_at > ${since}`);
      parts.push(`SELECT CASE WHEN se.status = 'cancelled' THEN 'cancel' ELSE 'close' END, se.ended_at, st.name,
                         COALESCE(NULLIF(se.customer_name, ''), c.name), se.minutes, se.total_due, se.payment_method, ${who}
                  FROM sessions se JOIN stations st ON st.id = se.station_id
                  LEFT JOIN customers c ON c.id = se.customer_id LEFT JOIN users u ON u.id = se.closed_by
                  WHERE se.status <> 'active' AND se.ended_at > ${since}`);
    }
    if (on('bar')) {
      parts.push(`SELECT 'sale', sa.created_at, NULL, NULL,
                         (SELECT COALESCE(SUM(si.qty), 0)::int FROM sale_items si WHERE si.sale_id = sa.id), sa.total, sa.payment_method, ${who}
                  FROM sales sa LEFT JOIN users u ON u.id = sa.created_by
                  WHERE sa.session_id IS NULL AND sa.stay_id IS NULL AND sa.deleted_at IS NULL AND sa.created_at > ${since}`);
    }
    // Долги клиентов (имя и сумма) — только тем, кто и так видит должников
    if (on('debts') && (can(u, 'debts.manage') || can(u, 'reports.view'))) {
      parts.push(`SELECT 'repay', p.created_at, NULL, c.name, NULL, p.amount, p.method, ${who}
                  FROM payments p JOIN debts d ON d.id = p.debt_id JOIN customers c ON c.id = d.customer_id
                  LEFT JOIN users u ON u.id = p.created_by
                  WHERE p.source = 'debt' AND p.voided_at IS NULL AND p.created_at > ${since}`);
      parts.push(`SELECT 'debt', d.created_at, NULL, c.name, NULL, d.amount, NULL, ${who}
                  FROM debts d JOIN customers c ON c.id = d.customer_id LEFT JOIN users u ON u.id = d.created_by
                  WHERE d.source = 'manual' AND d.voided_at IS NULL AND d.created_at > ${since}`);
    }
    // Салон: новые записи клиентов через Telegram, отмены клиентом, оплаченные визиты
    if (on('salon') && (can(u, 'visits.manage') || can(u, 'reports.view'))) {
      const master = `COALESCE(NULLIF(m.full_name, ''), m.username)`;
      const client = `COALESCE(c.name, NULLIF(v.customer_name, ''))`;
      parts.push(`SELECT 'visit_online', v.created_at, to_char(v.starts_at AT TIME ZONE '${config.clubTimezone}', 'DD.MM HH24:MI') || ' · ' || ${master},
                         ${client}, NULL, NULL, NULL, 'Telegram'
                  FROM visits v LEFT JOIN users m ON m.id = v.master_id LEFT JOIN customers c ON c.id = v.customer_id
                  WHERE v.source = 'telegram' AND v.created_at > ${since}`);
      parts.push(`SELECT 'visit_cancel', v.updated_at, to_char(v.starts_at AT TIME ZONE '${config.clubTimezone}', 'DD.MM HH24:MI') || ' · ' || ${master},
                         ${client}, NULL, NULL, NULL, 'клиент в Telegram'
                  FROM visits v LEFT JOIN users m ON m.id = v.master_id LEFT JOIN customers c ON c.id = v.customer_id
                  WHERE v.status = 'cancelled' AND v.cancel_reason = 'Клиент отменил в Telegram' AND v.updated_at > ${since}`);
      parts.push(`SELECT 'visit_paid', v.updated_at, ${master}, ${client}, NULL, v.total_due, v.payment_method, ${who}
                  FROM visits v LEFT JOIN users m ON m.id = v.master_id LEFT JOIN customers c ON c.id = v.customer_id
                  LEFT JOIN users u ON u.id = v.closed_by
                  WHERE v.status = 'done' AND v.updated_at > ${since}`);
    }
    if (on('expenses') && (can(u, 'reports.view') || can(u, 'expenses.manage'))) {
      parts.push(`SELECT 'expense', e.created_at, e.category, NULL, NULL, e.amount, e.payment_method, ${who}
                  FROM expenses e LEFT JOIN users u ON u.id = e.created_by
                  WHERE e.deleted_at IS NULL AND e.created_at > ${since}`);
    }
    if (!parts.length) {
      res.json({ rows: [] });
      return;
    }
    const { rows } = await query(`SELECT * FROM (${parts.map((x) => `(${x})`).join(' UNION ALL ')}) ev(kind, at, place, client, minutes, amount, method, by) ORDER BY at DESC LIMIT $1`, [limit]);
    res.json({
      rows: rows.map((r) => ({
        kind: r.kind,
        at: r.at,
        place: r.place ?? null,
        client: r.client ?? null,
        minutes: r.minutes === null ? null : Number(r.minutes),
        amount: r.amount === null ? null : Number(r.amount),
        method: r.method ?? null,
        by: r.by ?? null,
      })),
    });
  }),
);

reportsRouter.get(
  '/today',
  asyncHandler(async (req, res) => {
    res.json(await buildSummary(can(req.user, 'reports.view'), req.user!.modules));
  }),
);
