import type { FastifyRequest } from 'fastify';
import type { NativeRouter } from '../../../http/native.js';
import { HttpError, parseBody, parseId } from '../../../middleware/errors.js';
import { isManager } from '../../../middleware/auth.js';
import { notOwner } from './sessions.context.js';
import { closeSchema } from './sessions.close.schema.js';
import { closeSession, cancelSession } from './sessions.close.service.js';

const id = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);

export function closeRoutes(r: NativeRouter) {
  // Закрытие сессии с оплатой: сумма считается на сервере в одной транзакции
  r.post('/:id(^\\d+$)/close', { perms: ['session.close'] }, async (req) => {
    const sid = id(req);
    const b = parseBody(closeSchema, req.body, 'Укажите способ оплаты');
    const user = req.user!;
    if (b.amountFinal !== undefined && !isManager(user)) {
      throw new HttpError(403, 'Изменить сумму может только администратор', 'FORBIDDEN', 'amountFinal');
    }
    // Владелец сессии не закрывает (аварийной остановки владельцем больше нет)
    notOwner(user);
    return closeSession(sid, b, user);
  });

  // Отмена сессии (ошибочный старт): работник — в первые 5 минут, с правом session.void — всегда
  r.post('/:id(^\\d+$)/cancel', { preGuard: notOwner, perms: ['session.start', 'session.void'] }, async (req) => {
    const body = req.body as { reason?: unknown } | undefined;
    const reason = typeof body?.reason === 'string' ? body.reason.slice(0, 200) : '';
    return cancelSession(id(req), req.user!, reason);
  });
}
