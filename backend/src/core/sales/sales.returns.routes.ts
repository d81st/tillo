import type { FastifyRequest } from 'fastify';
import type { NativeRouter, RouteOptions } from '../../http/native.js';
import { HttpError, parseBody, parseId } from '../../middleware/errors.js';
import { createReturnSchema } from './sales.returns.schema.js';
import { returnableSales, returnInfo, createReturn } from './sales.returns.service.js';

const id = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);
// Найти и посмотреть — и тем, кто видит отчёты (владелец: только просмотр); оформить возврат — sales.refund
const SEE: RouteOptions = { perms: ['sales.refund', 'reports.view'] };

export function returnsRoutes(r: NativeRouter) {
  /** Найти чек для возврата: по номеру (#123) или названию товара — оплаченные чеки кассы за 30 дней */
  r.get('/returnable', SEE, async (req) => {
    const raw = (req.query as Record<string, unknown>).q;
    return returnableSales(typeof raw === 'string' ? raw.trim().replace(/^#/, '') : '');
  });
  /** Чек для возврата: позиции, сколько уже вернули и сколько ещё можно */
  r.get('/:id(^\\d+$)/return-info', SEE, async (req) => returnInfo(id(req)));
  /**
   * Возврат: выбранные позиции (штуки или граммы) — деньги из кассы текущей смены, товар на полку или в брак.
   * Сумма — пропорционально тому, что покупатель заплатил за позицию (со скидкой чека); последние единицы — остаток точно.
   */
  r.post('/:id(^\\d+$)/returns', { perms: ['sales.refund'] }, async (req, reply) => {
    const sid = id(req);
    const b = parseBody(createReturnSchema, req.body);
    if (new Set(b.items.map((i) => i.saleItemId)).size !== b.items.length) throw new HttpError(400, 'Позиция указана дважды', 'VALIDATION', 'items');
    const out = await createReturn(sid, b, req.user!);
    reply.code(201);
    return out;
  });
}
