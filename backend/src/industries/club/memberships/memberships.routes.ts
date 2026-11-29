import { Router } from 'express';
import { requireModule } from '../../../core/lib/modules.js';
import { asyncHandler, parseBody, parseId } from '../../../middleware/errors.js';
import { authRequired, can, requirePerm } from '../../../middleware/auth.js';
import { cancelSchema, planSchema, sellSchema } from './memberships.schema.js';
import { cancelMembership, customerMemberships, listMemberships, listPlans, savePlan, sellMembership } from './memberships.service.js';

/**
 * Абонементы: предоплаченные часы на клиенте. Тарифы абонементов — у того, кто ведёт точки;
 * продаёт кассир (принимает деньги), отменяет с возвратом — тот, кто может отменять операции.
 */
export const membershipsRouter = Router();
membershipsRouter.use(authRequired, requireModule('stations'));

membershipsRouter.get(
  '/plans',
  asyncHandler(async (req, res) => {
    res.json(await listPlans(can(req.user, 'stations.manage')));
  }),
);

membershipsRouter.post(
  '/plans',
  requirePerm('stations.manage'),
  asyncHandler(async (req, res) => {
    res.status(201).json(await savePlan(null, parseBody(planSchema, req.body), req.user!.id));
  }),
);

membershipsRouter.put(
  '/plans/:id(\\d+)',
  requirePerm('stations.manage'),
  asyncHandler(async (req, res) => {
    res.json(await savePlan(parseId(req.params.id), parseBody(planSchema, req.body), req.user!.id));
  }),
);

membershipsRouter.get(
  '/',
  requirePerm('session.close', 'session.start', 'reports.view'),
  asyncHandler(async (req, res) => {
    res.json(await listMemberships(typeof req.query.q === 'string' ? req.query.q : ''));
  }),
);

membershipsRouter.get(
  '/customers/:id(\\d+)',
  requirePerm('session.close', 'session.start', 'reports.view'),
  asyncHandler(async (req, res) => {
    res.json(await customerMemberships(parseId(req.params.id)));
  }),
);

membershipsRouter.post(
  '/sell',
  requirePerm('session.close'),
  asyncHandler(async (req, res) => {
    res.status(201).json(await sellMembership(parseBody(sellSchema, req.body), req.user!));
  }),
);

membershipsRouter.post(
  '/:id(\\d+)/cancel',
  requirePerm('session.void'),
  asyncHandler(async (req, res) => {
    res.json(await cancelMembership(parseId(req.params.id), parseBody(cancelSchema, req.body), req.user!));
  }),
);
