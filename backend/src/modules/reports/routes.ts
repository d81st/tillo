import { Router, type Request } from 'express';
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
    const report = await buildReport(pool, filter);
    // Сравнение с предыдущим периодом той же длины
    let compare = null;
    if (filter.kind === 'range') {
      const len = filter.to.getTime() - filter.from.getTime();
      const prev = await coreNumbers(pool, { kind: 'range', from: new Date(filter.from.getTime() - len), to: filter.from });
      compare = {
        revenue: prev.revenue,
        netProfit: prev.netProfit,
        revenueDeltaPct: prev.revenue > 0 ? Math.round(((report.kpi.revenue - prev.revenue) / prev.revenue) * 1000) / 10 : null,
      };
    }
    // Брони за период — только если модуль включён
    const mods = req.user!.modules;
    const bookings = mods.includes('stations') && mods.includes('bookings') ? await bookingStats(pool, filter.from, filter.to) : null;
    res.json({ label, from: filter.from, to: filter.to, shiftId: filter.kind === 'shift' ? filter.shiftId : null, ...report, compare, bookings });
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

reportsRouter.get(
  '/today',
  asyncHandler(async (req, res) => {
    res.json(await buildSummary(can(req.user, 'reports.view'), req.user!.modules));
  }),
);
