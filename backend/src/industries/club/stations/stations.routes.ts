import type { FastifyRequest } from 'fastify';
import { withDefaults, type NativeRoutes, type RouteOptions } from '../../../http/native.js';
import { parseBody, parseId } from '../../../middleware/errors.js';
import { bulkStationsSchema, stationSchema } from './stations.schema.js';
import { listStations, createStation, createStations, updateStation, removeStation } from './stations.service.js';

const id = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);
const MANAGE: RouteOptions = { perms: ['stations.manage'] };

/** Точки клуба (столы, приставки). Родные маршруты Fastify. */
export const stationsRoutes: NativeRoutes = (root) => {
  const r = withDefaults(root, { module: 'stations' });
  r.get('/', {}, async () => listStations());
  r.post('/', MANAGE, async (req, reply) => {
    const out = await createStation(parseBody(stationSchema, req.body), req.user!.id);
    reply.code(201);
    return out;
  });
  r.post('/bulk', MANAGE, async (req, reply) => {
    const out = await createStations(parseBody(bulkStationsSchema, req.body), req.user!.id);
    reply.code(201);
    return out;
  });
  r.put('/:id(^\\d+$)', MANAGE, async (req) => updateStation(id(req), parseBody(stationSchema, req.body), req.user!.id));
  r.delete('/:id(^\\d+$)', MANAGE, async (req) => removeStation(id(req), req.user!.id));
};
