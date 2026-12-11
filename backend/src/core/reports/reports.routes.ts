import type { NativeRoutes } from '../../http/native.js';
import { can, seesShiftMoney } from '../../middleware/auth.js';
import { activityFeed, buildSummary, fullReport, reportLines, todayBrief } from './reports.service.js';

type Query = Record<string, unknown>;

/** Отчёты. Родные маршруты Fastify. */
export const reportsRoutes: NativeRoutes = (r) => {
  // Полный отчёт: KPI, кассы по каналам, долги, направления, срезы
  r.get('/', { perms: ['reports.view'] }, async (req) => {
    const q = req.query as Query;
    return fullReport(q, q.brief === '1', req.user!.modules);
  });

  // Детализация строки отчёта (раскрываемые строки)
  r.get('/details', { perms: ['reports.view'] }, async (req) => {
    const q = req.query as Query;
    const pick = (k: string) => (typeof q[k] === 'string' ? (q[k] as string) : undefined);
    const opts = { method: pick('method'), source: pick('source'), category: pick('category'), zone: pick('zone') };
    return reportLines(q, String(q.kind ?? ''), opts);
  });

  /**
   * «Только что» на пульте: последние события клуба за 12 часов человеческим языком —
   * старты, оплаты, отмены, продажи бара, долги и расходы. Только по включённым модулям;
   * расходы — тем, кто видит отчёты или ведёт расходы.
   */
  r.get('/activity', {}, async (req) => {
    const limit = Math.min(Math.max(Number((req.query as Query).limit ?? 12) || 12, 1), 50);
    return activityFeed(req.user!, limit);
  });

  r.get('/today', {}, async (req) => todayBrief(req.user!));
};

/** Сводка пульта (/api/summary): цифры дня по правам и включённым модулям */
export const summaryRoutes: NativeRoutes = (r) => {
  r.get('/', {}, async (req) => {
    const u = req.user!;
    return buildSummary(can(u, 'reports.view'), u.modules, u.businessId, seesShiftMoney(u));
  });
};
