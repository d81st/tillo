import type { FastifyRequest } from 'fastify';
import type { NativeRouter, RouteOptions } from '../../http/native.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { ownerHandsOff } from './products.model.js';
import { countItemSchema, startCountSchema } from './products.count.schema.js';
import { cancelCount, finishCount, getCount, listCounts, setCountItem, startCount } from './products.count.service.js';

const param = (req: FastifyRequest, name: string) => parseId((req.params as Record<string, string>)[name]);
const COUNT: RouteOptions = { perms: ['bar.sell', 'bar.manage'] };
const COUNT_HANDS: RouteOptions = { ...COUNT, guard: ownerHandsOff };
const MANAGE_HANDS: RouteOptions = { perms: ['bar.manage'], guard: ownerHandsOff };

/**
 * Ревизия склада: считает кассир (право продавать) или администратор, проводит — администратор.
 * Владелец товар не двигает: смотрит ревизии и их итог, но не начинает и не проводит.
 */
export function countRoutes(r: NativeRouter) {
  r.get('/counts', COUNT, async () => listCounts());
  r.post('/counts', COUNT_HANDS, async (req, reply) => {
    const out = await startCount(parseBody(startCountSchema, req.body), req.user!.id);
    reply.code(201);
    return out;
  });
  r.get('/counts/:id(^\\d+$)', COUNT, async (req) => getCount(param(req, 'id')));
  r.put('/counts/:id(^\\d+$)/items/:productId(^\\d+$)', COUNT_HANDS, async (req) =>
    setCountItem(param(req, 'id'), param(req, 'productId'), parseBody(countItemSchema, req.body), req.user!.id),
  );
  r.post('/counts/:id(^\\d+$)/finish', MANAGE_HANDS, async (req) => finishCount(param(req, 'id'), req.user!.id));
  r.post('/counts/:id(^\\d+$)/cancel', MANAGE_HANDS, async (req) => cancelCount(param(req, 'id'), req.user!.id));
}
