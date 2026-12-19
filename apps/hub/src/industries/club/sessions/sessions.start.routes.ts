import type { NativeRouter } from '../../../http/native.js';
import { HttpError, parseBody } from '../../../middleware/errors.js';
import { startSchema, quoteSessionSchema } from './sessions.start.schema.js';
import { quoteSession, startSession } from './sessions.start.service.js';

export function startRoutes(r: NativeRouter) {
  // Предпросчёт при выборе лимита: «2 часа = 60 000 сум, до 13:22» / «15 000 сум = 30 минут»
  r.post('/quote', {}, async (req) => quoteSession(parseBody(quoteSessionSchema, req.body)));

  // Старт сессии на точке
  r.post('/start', { perms: ['session.start'] }, async (req, reply) => {
    const b = parseBody(startSchema, req.body, 'Укажите точку');
    if (b.prepayPartial) {
      const part = (b.prepay?.payments ?? []).reduce((sum, x) => sum + x.amount, 0);
      if (b.prepay?.debt) throw new HttpError(400, 'Часть предоплаты — только наличными или картой', 'VALIDATION', 'prepay');
      if (part <= 0) throw new HttpError(400, 'Укажите, сколько клиент вносит сейчас', 'VALIDATION', 'prepay');
    }
    const out = await startSession(b, req.user!);
    reply.code(201);
    return out;
  });
}
