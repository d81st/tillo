import { Router } from 'express';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { createReturnSchema } from './sales.returns.schema.js';
import { returnableSales, returnInfo, createReturn } from './sales.returns.service.js';

export const returnsRouter = Router();

/** Найти чек для возврата: по номеру (#123) или названию товара — оплаченные чеки кассы за 30 дней */

returnsRouter.get(
  '/returnable',
  // Найти и посмотреть — и тем, кто видит отчёты (владелец: только просмотр); оформить возврат — sales.refund
  requirePerm('sales.refund', 'reports.view'),
  asyncHandler(async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().replace(/^#/, '') : '';
    res.json(await returnableSales(q));
  }),
);

/** Чек для возврата: позиции, сколько уже вернули и сколько ещё можно */

returnsRouter.get(
  '/:id(\\d+)/return-info',
  requirePerm('sales.refund', 'reports.view'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await returnInfo(id));
  }),
);

/**
 * Возврат: выбранные позиции (штуки или граммы) — деньги из кассы текущей смены, товар на полку или в брак.
 * Сумма — пропорционально тому, что покупатель заплатил за позицию (со скидкой чека); последние единицы — остаток точно.
 */

returnsRouter.post(
  '/:id(\\d+)/returns',
  requirePerm('sales.refund'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(
      createReturnSchema,
      req.body,
    );
    if (new Set(b.items.map((i) => i.saleItemId)).size !== b.items.length) throw new HttpError(400, 'Позиция указана дважды', 'VALIDATION', 'items');
    const user = req.user!;
    res.status(201).json(await createReturn(id, b, user));
  }),
);
