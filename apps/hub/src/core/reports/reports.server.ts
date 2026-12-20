import { z } from 'zod';
import { fn } from '../../http/rpc.js';
import { can, seesShiftMoney } from '../../middleware/auth.js';
import { isoDates } from '../lib/iso.js';
import { activityFeed, buildSummary, fullReport, reportLines } from './reports.service.js';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата в формате ГГГГ-ММ-ДД');
/** Период отчёта: даты клуба from–to (по умолчанию сегодня), смена по номеру или текущая */
const period = z.object({
  from: day.optional(),
  to: day.optional(),
  shiftId: z.coerce.number().int().positive().optional(),
  shift: z.literal('current').optional(),
});
const word = z.string().max(60).optional();
const read = fn.route({ method: 'GET' });
const reports = read.meta({ perms: ['reports.view'] });

/** Отчёты и сводка (rpc.reports.*) */
export const reportsFns = {
  /** Полный отчёт: KPI, кассы по каналам, долги, направления, срезы; brief — пульту, без сравнений */
  full: reports
    .input(period.extend({ brief: z.boolean().default(false) }))
    .handler(async ({ input: { brief, ...q }, context }) => isoDates(await fullReport(q, brief, context.user.modules))),
  /** Детализация строки отчёта (раскрываемые строки): вид строки и её срез приходят от сервера в самом отчёте */
  details: reports
    .input(period.extend({ kind: z.string().max(30), method: word, source: word, category: word, zone: word }))
    .handler(async ({ input: { kind, method, source, category, zone, ...q } }) => isoDates(await reportLines(q, kind, { method, source, category, zone }))),
  /**
   * «Только что» на пульте: последние события клуба за 12 часов человеческим языком — старты, оплаты, отмены,
   * продажи бара, долги и расходы. Только по включённым модулям; расходы — тем, кто видит отчёты или ведёт расходы.
   */
  activity: read
    .input(z.object({ limit: z.number().int().min(1).max(50).default(12) }))
    .handler(async ({ input, context }) => isoDates(await activityFeed(context.user, input.limit))),
  /**
   * Сводка для шапки и пульта: цифры дня по правам и включённым модулям. Её опрашивает каждая открытая вкладка —
   * ответ без изменений уходит коротким 304 (ETag, http/native.ts); время сервера — в заголовке, не в теле.
   */
  summary: read.handler(async ({ context }) => {
    const u = context.user;
    return isoDates(await buildSummary(can(u, 'reports.view'), u.modules, u.businessId, seesShiftMoney(u)));
  }),
};
