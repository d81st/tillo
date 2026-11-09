import { Router } from 'express';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { can, requirePerm } from '../../middleware/auth.js';
import { materialsSchema, serviceSchema } from './salon.services.schema.js';
import { saveMaterials } from './salon.materials.js';
import { listServices, createService, updateService } from './salon.services.service.js';

export const servicesRouter = Router();

servicesRouter.get(
  '/services',
  asyncHandler(async (req, res) => {
    const all = can(req.user, 'services.manage');
    res.json(await listServices(all));
  }),
);

servicesRouter.post(
  '/services',
  requirePerm('services.manage'),
  asyncHandler(async (req, res) => {
    const d = parseBody(serviceSchema, req.body);
    res.status(201).json(await createService(d, req.user!.id));
  }),
);

servicesRouter.put(
  '/services/:id(\\d+)',
  requirePerm('services.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const d = parseBody(serviceSchema, req.body);
    res.json(await updateService(id, d, req.user!.id));
  }),
);

/** Расход материалов на услугу: оплата визита спишет их со склада */
servicesRouter.put(
  '/services/:id(\\d+)/materials',
  requirePerm('services.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await saveMaterials(id, parseBody(materialsSchema, req.body).items, req.user!.id));
  }),
);
