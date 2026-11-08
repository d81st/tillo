import { Router } from 'express';
import { HttpError, asyncHandler, parseBody } from '../../middleware/errors.js';
import { can, requirePerm } from '../../middleware/auth.js';
import { ownerHandsOff } from './products.model.js';
import { createReceiptSchema } from './products.supply.schema.js';
import { createReceipt, listReceipts } from './products.supply.service.js';

export const supplyRouter = Router();

/**
 * Приход товара документом: поставщик и позиции с количеством и закупочной ценой.
 * Остаток растёт (при отдельном складе — на складе), закупочная цена товара обновляется.
 * Оплатили поставщику сразу — это расход «Закупка» (наличные — из кассы открытой смены).
 */

supplyRouter.post(
  '/receipts',
  requirePerm('bar.sell', 'bar.manage'),
  ownerHandsOff,
  asyncHandler(async (req, res) => {
    const d = parseBody(
      createReceiptSchema,
      req.body,
      'Проверьте позиции прихода',
    );
    const user = req.user!;
    if (d.paidMethod && !(can(user, 'expenses.manage') && user.modules.includes('expenses'))) {
      throw new HttpError(403, 'Оплату поставщику проводит сотрудник с правом на расходы. Сохраните приход без оплаты.', 'FORBIDDEN', 'paidMethod');
    }
    if (new Set(d.items.map((i) => i.productId)).size !== d.items.length) {
      throw new HttpError(400, 'Товар указан дважды — сложите количество в одну строку', 'VALIDATION', 'items');
    }
    res.status(201).json(await createReceipt(d, user));
  }),
);

// Последние приходы: поставщик, сумма, позиции

supplyRouter.get(
  '/receipts',
  requirePerm('bar.sell', 'bar.manage'),
  asyncHandler(async (_req, res) => {
    res.json(await listReceipts());
  }),
);
