import type { FastifyRequest } from 'fastify';
import type { NativeRouter } from '../../http/native.js';
import { HttpError, parseBody, parseId } from '../../middleware/errors.js';
import { cancelGiftSchema, sellGiftSchema } from './salon.gifts.schema.js';
import { cancelGift, lookupGift, sellGift } from './salon.gifts.service.js';

const p = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);

/** Подарочный сертификат: сумма вперёд. Продаёт тот, кто принимает оплату. */
export function giftsRoutes(r: NativeRouter) {
  r.get('/gifts/lookup', { perms: ['visits.pay', 'visits.manage'] }, async (req) => {
    const code = (req.query as Record<string, unknown>).code;
    const card = await lookupGift(typeof code === 'string' ? code : '');
    if (!card) throw new HttpError(404, 'Сертификат не найден или уже использован');
    return card;
  });
  r.post('/gifts/sell', { perms: ['visits.pay'] }, async (req, reply) => {
    const d = parseBody(sellGiftSchema, req.body);
    reply.code(201);
    return sellGift(d, req.user!);
  });
  r.post('/gifts/:id(^\\d+$)/cancel', { perms: ['visits.manage'] }, async (req) => cancelGift(p(req), parseBody(cancelGiftSchema, req.body), req.user!));
}
