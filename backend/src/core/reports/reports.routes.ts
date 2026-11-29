import { Router } from 'express';
import { asyncHandler } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { activityFeed, fullReport, reportLines, todayBrief } from './reports.service.js';

export const reportsRouter = Router();

reportsRouter.use(authRequired);

// Полный отчёт: KPI, кассы по каналам, долги, направления, срезы

reportsRouter.get(
  '/',
  requirePerm('reports.view'),
  asyncHandler(async (req, res) => {
    res.json(await fullReport(req.query, req.query.brief === '1', req.user!.modules));
  }),
);

// Детализация строки отчёта (раскрываемые строки)

reportsRouter.get(
  '/details',
  requirePerm('reports.view'),
  asyncHandler(async (req, res) => {
    const pick = (k: string) => (typeof req.query[k] === 'string' ? (req.query[k] as string) : undefined);
    const opts = { method: pick('method'), source: pick('source'), category: pick('category'), zone: pick('zone') };
    res.json(await reportLines(req.query, String(req.query.kind ?? ''), opts));
  }),
);

/**
 * «Только что» на пульте: последние события клуба за 12 часов человеческим языком —
 * старты, оплаты, отмены, продажи бара, долги и расходы. Только по включённым модулям;
 * расходы — тем, кто видит отчёты или ведёт расходы.
 */

reportsRouter.get(
  '/activity',
  asyncHandler(async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit ?? 12) || 12, 1), 50);
    res.json(await activityFeed(req.user!, limit));
  }),
);

reportsRouter.get(
  '/today',
  asyncHandler(async (req, res) => {
    res.json(await todayBrief(req.user!));
  }),
);
