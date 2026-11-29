import { Router } from 'express';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { can, requirePerm } from '../../middleware/auth.js';
import { cancelPassSchema, passPlanSchema, sellPassSchema } from './salon.passes.schema.js';
import { cancelPass, customerPasses, listPassPlans, savePassPlan, sellPass } from './salon.passes.service.js';

/** Абонементы салона: пакет визитов. Тариф задаёт тот, кто ведёт услуги; продаёт тот, кто принимает оплату. */
export const passesRouter = Router();

passesRouter.get(
  '/passes/plans',
  asyncHandler(async (req, res) => {
    res.json(await listPassPlans(can(req.user, 'services.manage')));
  }),
);

passesRouter.post(
  '/passes/plans',
  requirePerm('services.manage'),
  asyncHandler(async (req, res) => {
    res.status(201).json(await savePassPlan(null, parseBody(passPlanSchema, req.body)));
  }),
);

passesRouter.put(
  '/passes/plans/:id(\\d+)',
  requirePerm('services.manage'),
  asyncHandler(async (req, res) => {
    res.json(await savePassPlan(parseId(req.params.id), parseBody(passPlanSchema, req.body)));
  }),
);

passesRouter.get(
  '/passes',
  requirePerm('visits.pay', 'visits.manage', 'reports.view'),
  asyncHandler(async (req, res) => {
    const customerId = Number(req.query.customerId);
    if (!Number.isInteger(customerId) || customerId <= 0) {
      res.json([]);
      return;
    }
    res.json(await customerPasses(customerId));
  }),
);

passesRouter.post(
  '/passes/sell',
  requirePerm('visits.pay'),
  asyncHandler(async (req, res) => {
    res.status(201).json(await sellPass(parseBody(sellPassSchema, req.body), req.user!));
  }),
);

passesRouter.post(
  '/passes/:id(\\d+)/cancel',
  requirePerm('visits.manage'),
  asyncHandler(async (req, res) => {
    res.json(await cancelPass(parseId(req.params.id), parseBody(cancelPassSchema, req.body), req.user!));
  }),
);
