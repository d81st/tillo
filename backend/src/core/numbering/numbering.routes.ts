import type { FastifyRequest } from 'fastify';
import type { NativeRoutes } from '../../http/native.js';
import { can } from '../../middleware/auth.js';
import { HttpError, parseBody } from '../../middleware/errors.js';
import { pool } from '../../db/pool.js';
import { infoQuery, numberingConfigSchema, nextQuery } from './numbering.schema.js';
import { getSeries } from './numbering.series.js';
import { nextNumber, numberInfo, numberingList, saveNumberingConfig } from './numbering.service.js';

const seriesOf = (req: FastifyRequest) => String((req.params as { series: string }).series);

/** Ряд, который сотруднику виден: его модуль включён и есть право вести такие документы; иначе — «нет такого ряда» */
function visibleSeries(req: FastifyRequest) {
  const s = getSeries(seriesOf(req));
  if (!req.user!.modules.includes(s.module) || !s.perms.some((p) => can(req.user!, p))) throw new HttpError(404, 'Такого ряда номеров нет');
  return s;
}

/**
 * Нумерация: следующий номер ряда спрашивает тот, кто ведёт документы; шаблон меняет владелец и администратор (settings.manage).
 * Родные маршруты Fastify.
 */
export const numberingRoutes: NativeRoutes = (r) => {
  r.get('/', { perms: ['settings.manage'] }, async (req) => numberingList(req.user!));
  r.get('/:series/next', {}, async (req) => nextNumber(pool, visibleSeries(req).key, parseBody(nextQuery, req.query).date));
  r.get('/:series/info', {}, async (req) => {
    const s = visibleSeries(req);
    const q = parseBody(infoQuery, req.query);
    return numberInfo(pool, s.key, q.date, q.exclude);
  });
  r.put('/:series', { perms: ['settings.manage'] }, async (req) => saveNumberingConfig(seriesOf(req), parseBody(numberingConfigSchema, req.body), req.user!));
};
