import { Router } from 'express';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { planSchema, packageSchema } from './settings.rates.schema.js';
import { listRatePlans, createRatePlan, updateRatePlan, removeRatePlan, listPackages, createPackage, updatePackage, removePackage } from './settings.rates.service.js';

/** Тарифы и пакеты точек — часть настроек клуба, модуль «Точки» */
export const ratesRouter = Router();

ratesRouter.get(
  '/rate-plans',
  asyncHandler(async (_req, res) => {
    res.json(await listRatePlans());
  }),
);

ratesRouter.post(
  '/rate-plans',
  requirePerm('stations.manage'),
  asyncHandler(async (req, res) => {
    const b = parseBody(planSchema, req.body);
    res.status(201).json(await createRatePlan(b, req.user!.id));
  }),
);

ratesRouter.put(
  '/rate-plans/:id(\\d+)',
  requirePerm('stations.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(planSchema, req.body);
    res.json(await updateRatePlan(id, b, req.user!.id));
  }),
);

ratesRouter.delete(
  '/rate-plans/:id(\\d+)',
  requirePerm('stations.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await removeRatePlan(id, req.user!.id));
  }),
);

ratesRouter.get(
  '/packages',
  asyncHandler(async (req, res) => {
    const onlyActive = req.query.active === '1';
    res.json(await listPackages(onlyActive));
  }),
);

ratesRouter.post(
  '/packages',
  requirePerm('stations.manage'),
  asyncHandler(async (req, res) => {
    const b = parseBody(packageSchema, req.body);
    res.status(201).json(await createPackage(b, req.user!.id));
  }),
);

ratesRouter.put(
  '/packages/:id(\\d+)',
  requirePerm('stations.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(packageSchema, req.body);
    res.json(await updatePackage(id, b, req.user!.id));
  }),
);

ratesRouter.delete(
  '/packages/:id(\\d+)',
  requirePerm('stations.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await removePackage(id, req.user!.id));
  }),
);
