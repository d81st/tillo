import { Router } from 'express';
import { requireModule } from '../../../core/lib/modules.js';
import { asyncHandler, parseBody } from '../../../middleware/errors.js';
import { authRequired, requirePerm } from '../../../middleware/auth.js';
import { planSchema } from './plan.schema.js';
import { getPlan, savePlan } from './plan.service.js';

/**
 * План зала: этажи, комнаты, предметы и место каждой точки.
 * Видят все, у кого есть «Точки»; меняет тот, кто управляет точками. План сохраняется целиком одним запросом —
 * так редактор не оставит полусохранённый этаж.
 */
export const planRouter = Router();

planRouter.use(authRequired, requireModule('stations'));

planRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json(await getPlan());
  }),
);

planRouter.put(
  '/',
  requirePerm('stations.manage'),
  asyncHandler(async (req, res) => {
    const b = parseBody(planSchema, req.body, 'Неверный план');

    res.json(await savePlan(b, req.user!.id));
  }),
);
