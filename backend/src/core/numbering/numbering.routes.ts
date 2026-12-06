import { Router } from 'express';
import { asyncHandler, parseBody } from '../../middleware/errors.js';
import { authRequired, can, requirePerm } from '../../middleware/auth.js';
import { HttpError } from '../../middleware/errors.js';
import { pool } from '../../db/pool.js';
import { infoQuery, numberingConfigSchema, nextQuery } from './numbering.schema.js';
import { getSeries } from './numbering.series.js';
import { nextNumber, numberInfo, numberingList, saveNumberingConfig } from './numbering.service.js';

/** Нумерация: следующий номер ряда спрашивает тот, кто ведёт документы; шаблон меняет владелец и администратор (settings.manage) */
export const numberingRouter = Router();
numberingRouter.use(authRequired);
numberingRouter.get('/', requirePerm('settings.manage'), asyncHandler(async (req, res) => res.json(await numberingList(req.user!))));
numberingRouter.get(
  '/:series/next',
  asyncHandler(async (req, res) => {
    const s = getSeries(String(req.params.series));
    if (!req.user!.modules.includes(s.module) || !s.perms.some((p) => can(req.user!, p))) throw new HttpError(404, 'Такого ряда номеров нет');
    res.json(await nextNumber(pool, s.key, parseBody(nextQuery, req.query).date));
  }),
);
numberingRouter.get(
  '/:series/info',
  asyncHandler(async (req, res) => {
    const s = getSeries(String(req.params.series));
    if (!req.user!.modules.includes(s.module) || !s.perms.some((p) => can(req.user!, p))) throw new HttpError(404, 'Такого ряда номеров нет');
    const q = parseBody(infoQuery, req.query);
    res.json(await numberInfo(pool, s.key, q.date, q.exclude));
  }),
);
numberingRouter.put(
  '/:series',
  requirePerm('settings.manage'),
  asyncHandler(async (req, res) => res.json(await saveNumberingConfig(String(req.params.series), parseBody(numberingConfigSchema, req.body), req.user!))),
);
