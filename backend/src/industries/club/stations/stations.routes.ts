import { Router } from 'express';
import { requireModule } from '../../../core/lib/modules.js';
import { asyncHandler, parseBody, parseId } from '../../../middleware/errors.js';
import { authRequired, requirePerm } from '../../../middleware/auth.js';
import { bulkStationsSchema, stationSchema } from './stations.schema.js';
import { listStations, createStation, createStations, updateStation, removeStation } from './stations.service.js';

export const stationsRouter = Router();

stationsRouter.use(authRequired, requireModule('stations'));

stationsRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json(await listStations());
  }),
);

stationsRouter.post(
  '/',
  requirePerm('stations.manage'),
  asyncHandler(async (req, res) => {
    const d = parseBody(stationSchema, req.body);
    res.status(201).json(await createStation(d, req.user!.id));
  }),
);

stationsRouter.post(
  '/bulk',
  requirePerm('stations.manage'),
  asyncHandler(async (req, res) => {
    res.status(201).json(await createStations(parseBody(bulkStationsSchema, req.body), req.user!.id));
  }),
);

stationsRouter.put(
  '/:id(\\d+)',
  requirePerm('stations.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const d = parseBody(stationSchema, req.body);
    res.json(await updateStation(id, d, req.user!.id));
  }),
);

stationsRouter.delete(
  '/:id(\\d+)',
  requirePerm('stations.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await removeStation(id, req.user!.id));
  }),
);
