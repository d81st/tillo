import type { FastifyRequest } from 'fastify';
import type { NativeRouter, RouteOptions } from '../../http/native.js';
import { HttpError, parseBody, parseId } from '../../middleware/errors.js';
import { can, type AuthUser } from '../../middleware/auth.js';
import { ownerHandsOff } from './products.model.js';
import { createReceiptSchema } from './products.supply.schema.js';
import { receiveOrderSchema, supplierOrderSchema } from './products.orders.schema.js';
import { cancelSupplierOrder, createSupplierOrder, listSupplierOrders, receiveSupplierOrder } from './products.orders.service.js';
import { listExpiring } from './products.batches.js';
import { createReceipt, listReceipts } from './products.supply.service.js';

const id = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);
const HANDS: RouteOptions = { perms: ['bar.sell', 'bar.manage'], guard: ownerHandsOff };
const SEE: RouteOptions = { perms: ['bar.sell', 'bar.manage', 'reports.view'] };
/** Оплата поставщику — это расход: нужно право на расходы и включённый модуль */
const paysSupplier = (user: AuthUser) => can(user, 'expenses.manage') && user.modules.includes('expenses');

/**
 * Приход товара документом: поставщик и позиции с количеством и закупочной ценой.
 * Остаток растёт (при отдельном складе — на складе), закупочная цена товара обновляется.
 * Оплатили поставщику сразу — это расход «Закупка» (наличные — из кассы открытой смены).
 */
export function supplyRoutes(r: NativeRouter) {
  r.post('/receipts', HANDS, async (req, reply) => {
    const d = parseBody(createReceiptSchema, req.body, 'Проверьте позиции прихода');
    const user = req.user!;
    if (d.paidMethod && !paysSupplier(user)) {
      throw new HttpError(403, 'Оплату поставщику проводит сотрудник с правом на расходы. Сохраните приход без оплаты.', 'FORBIDDEN', 'paidMethod');
    }
    if (new Set(d.items.map((i) => i.productId)).size !== d.items.length) {
      throw new HttpError(400, 'Товар указан дважды — сложите количество в одну строку', 'VALIDATION', 'items');
    }
    const out = await createReceipt(d, user);
    reply.code(201);
    return out;
  });
  // Партии со сроком годности: что скоро истекает
  r.get('/batches', SEE, async (req) => {
    const q = req.query as Record<string, unknown>;
    return listExpiring(Math.min(Math.max(Number(q.days ?? 30) || 30, 1), 365));
  });
  r.get('/supplier-orders', SEE, async () => listSupplierOrders());
  r.post('/supplier-orders', { perms: ['bar.manage'] }, async (req, reply) => {
    const out = await createSupplierOrder(parseBody(supplierOrderSchema, req.body), req.user!);
    reply.code(201);
    return out;
  });
  r.post('/supplier-orders/:id(^\\d+$)/cancel', { perms: ['bar.manage'] }, async (req) => cancelSupplierOrder(id(req)));
  r.post('/supplier-orders/:id(^\\d+$)/receive', HANDS, async (req, reply) => {
    const d = parseBody(receiveOrderSchema, req.body ?? {});
    const user = req.user!;
    if (d.paidMethod && !paysSupplier(user)) {
      throw new HttpError(403, 'Оплату поставщику проводит сотрудник с правом на расходы. Примите заказ без оплаты.', 'FORBIDDEN', 'paidMethod');
    }
    const out = await receiveSupplierOrder(id(req), d, user);
    reply.code(201);
    return out;
  });
  // Последние приходы: поставщик, сумма, позиции
  r.get('/receipts', { perms: ['bar.sell', 'bar.manage'] }, async () => listReceipts());
}
