import { Router } from 'express';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { can, requirePerm } from '../../middleware/auth.js';
import { ownerHandsOff } from './products.model.js';
import { createReceiptSchema } from './products.supply.schema.js';
import { receiveOrderSchema, supplierOrderSchema } from './products.orders.schema.js';
import { cancelSupplierOrder, createSupplierOrder, listSupplierOrders, receiveSupplierOrder } from './products.orders.service.js';
import { listExpiring } from './products.batches.js';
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
  '/batches',
  requirePerm('bar.sell', 'bar.manage', 'reports.view'),
  asyncHandler(async (req, res) => {
    const days = Math.min(Math.max(Number(req.query.days ?? 30) || 30, 1), 365);
    res.json(await listExpiring(days));
  }),
);

supplyRouter.get(
  '/supplier-orders',
  requirePerm('bar.sell', 'bar.manage', 'reports.view'),
  asyncHandler(async (_req, res) => {
    res.json(await listSupplierOrders());
  }),
);

supplyRouter.post(
  '/supplier-orders',
  requirePerm('bar.manage'),
  asyncHandler(async (req, res) => {
    res.status(201).json(await createSupplierOrder(parseBody(supplierOrderSchema, req.body), req.user!));
  }),
);

supplyRouter.post(
  '/supplier-orders/:id(\\d+)/cancel',
  requirePerm('bar.manage'),
  asyncHandler(async (req, res) => {
    res.json(await cancelSupplierOrder(parseId(req.params.id)));
  }),
);

supplyRouter.post(
  '/supplier-orders/:id(\\d+)/receive',
  requirePerm('bar.sell', 'bar.manage'),
  ownerHandsOff,
  asyncHandler(async (req, res) => {
    const d = parseBody(receiveOrderSchema, req.body ?? {});
    const user = req.user!;
    if (d.paidMethod && !(can(user, 'expenses.manage') && user.modules.includes('expenses'))) {
      throw new HttpError(403, 'Оплату поставщику проводит сотрудник с правом на расходы. Примите заказ без оплаты.', 'FORBIDDEN', 'paidMethod');
    }
    res.status(201).json(await receiveSupplierOrder(parseId(req.params.id), d, user));
  }),
);

supplyRouter.get(
  '/receipts',
  requirePerm('bar.sell', 'bar.manage'),
  asyncHandler(async (_req, res) => {
    res.json(await listReceipts());
  }),
);
