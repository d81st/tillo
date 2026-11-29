import { Router } from 'express';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { ownerHandsOff } from './products.model.js';
import { moveStockSchema } from './products.stock.schema.js';
import { moveStock, productMoves } from './products.stock.service.js';

export const stockRouter = Router();

/**
 * Движение товара. Ведёт кассир (право продавать бар) или администратор; владелец и админ видят всё в истории и журнале.
 * Отдельный склад выключен — всё на баре. Включён: приход — на склад, «В бар» переносит со склада на бар,
 * «На склад» — обратно; списание и инвентаризация — там, где указано. Больше, чем есть, не выдать и не списать.
 */

stockRouter.post(
  '/:id(\\d+)/stock',
  requirePerm('bar.sell', 'bar.manage'),
  ownerHandsOff,
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const d = parseBody(
      moveStockSchema,
      req.body,
    );
    if (d.kind !== 'inventory' && d.qty <= 0) throw new HttpError(400, 'Количество должно быть больше нуля', 'VALIDATION', 'qty');
    if (d.kind === 'writeoff' && d.comment.length < 2) {
      throw new HttpError(400, 'Укажите причину списания', 'VALIDATION', 'comment');
    }
    res.json(await moveStock(id, d, req.user!.id));
  }),
);

stockRouter.get(
  '/:id(\\d+)/moves',
  requirePerm('bar.sell', 'bar.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await productMoves(id));
  }),
);
