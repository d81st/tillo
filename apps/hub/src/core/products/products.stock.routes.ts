import type { FastifyRequest } from 'fastify';
import type { NativeRouter } from '../../http/native.js';
import { HttpError, parseBody, parseId } from '../../middleware/errors.js';
import { ownerHandsOff } from './products.model.js';
import { moveStockSchema } from './products.stock.schema.js';
import { moveStock, productMoves } from './products.stock.service.js';

const id = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);

/**
 * Движение товара. Ведёт кассир (право продавать бар) или администратор; владелец и админ видят всё в истории и журнале.
 * Отдельный склад выключен — всё на баре. Включён: приход — на склад, «В бар» переносит со склада на бар,
 * «На склад» — обратно; списание и инвентаризация — там, где указано. Больше, чем есть, не выдать и не списать.
 */
export function stockRoutes(r: NativeRouter) {
  r.post('/:id(^\\d+$)/stock', { perms: ['bar.sell', 'bar.manage'], guard: ownerHandsOff }, async (req) => {
    const pid = id(req);
    const d = parseBody(moveStockSchema, req.body);
    if (d.kind !== 'inventory' && d.qty <= 0) throw new HttpError(400, 'Количество должно быть больше нуля', 'VALIDATION', 'qty');
    if (d.kind === 'writeoff' && d.comment.length < 2) {
      throw new HttpError(400, 'Укажите причину списания', 'VALIDATION', 'comment');
    }
    return moveStock(pid, d, req.user!.id);
  });
  r.get('/:id(^\\d+$)/moves', { perms: ['bar.sell', 'bar.manage'] }, async (req) => productMoves(id(req)));
}
