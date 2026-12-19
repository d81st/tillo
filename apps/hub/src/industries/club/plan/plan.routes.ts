import type { NativeRoutes } from '../../../http/native.js';
import { parseBody } from '../../../middleware/errors.js';
import { planSchema } from './plan.schema.js';
import { getPlan, savePlan } from './plan.service.js';

/**
 * План зала: этажи, комнаты, предметы и место каждой точки.
 * Видят все, у кого есть «Точки»; меняет тот, кто управляет точками. План сохраняется целиком одним запросом —
 * так редактор не оставит полусохранённый этаж. Родные маршруты Fastify.
 */
export const planRoutes: NativeRoutes = (r) => {
  r.get('/', { module: 'stations' }, async () => getPlan());
  r.put('/', { module: 'stations', perms: ['stations.manage'] }, async (req) => savePlan(parseBody(planSchema, req.body, 'Неверный план'), req.user!.id));
};
