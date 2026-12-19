import type { NativeRouter } from '../../http/native.js';
import { HttpError, parseBody, parseId } from '../../middleware/errors.js';
import { isManager } from '../../middleware/auth.js';
import { correctDebtSchema, createDebtSchema } from './debts.posting.schema.js';
import { correctDebt, createDebt } from './debts.posting.service.js';

export function postingRoutes(r: NativeRouter) {
  // Исправление ошибочного долга: только уменьшение, с причиной; в журнале — встречная запись
  r.post('/:id(^\\d+$)/correct', { perms: ['debts.manage'] }, async (req) => {
    const id = parseId((req.params as Record<string, string>).id);
    if (!isManager(req.user)) throw new HttpError(403, 'Исправлять долг может только администратор или владелец', 'FORBIDDEN');
    return correctDebt(id, parseBody(correctDebtSchema, req.body), req.user!);
  });

  // Новый долг вручную («под запись»)
  r.post('/', { perms: ['debts.manage'] }, async (req, reply) => {
    const b = parseBody(createDebtSchema, req.body);
    const out = await createDebt(b, req.user!);
    reply.code(201);
    return out;
  });
}
