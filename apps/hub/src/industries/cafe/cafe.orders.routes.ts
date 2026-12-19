import type { FastifyRequest } from 'fastify';
import type { NativeRouter } from '../../http/native.js';
import { SEE } from './cafe.access.js';
import { pool } from '../../db/pool.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { one } from './cafe.orders.model.js';
import { openOrderSchema, addItemSchema, updateItemSchema, cancelItemSchema, moveOrderSchema, cancelOrderSchema } from './cafe.orders.schema.js';
import { hallBoard, openOrder, addItem, updateItem, cancelItem, sendToKitchen, moveOrder, cancelOrder } from './cafe.orders.service.js';

const p = (req: FastifyRequest, name = 'id') => parseId((req.params as Record<string, string>)[name]);

export function ordersRoutes(r: NativeRouter) {
  const manage = { perms: ['orders.manage' as const] };
  const manageOrPay = { perms: ['orders.manage' as const, 'orders.pay' as const] };
  // Зал: столы с открытыми заказами и заказы с собой
  r.get('/board', { perms: [...SEE] }, async () => hallBoard());
  r.get('/orders/:id(^\\d+$)', { perms: [...SEE] }, async (req) => one(pool, p(req)));
  // Новый заказ: на стол (за столом не должно быть открытого) или с собой
  r.post('/orders', manage, async (req, reply) => {
    const d = parseBody(openOrderSchema, req.body);
    reply.code(201);
    return openOrder(d, req.user!.id);
  });
  // Добавить позицию: цена — из меню на момент заказа; одинаковая новая позиция без комментария складывается
  r.post('/orders/:id(^\\d+$)/items', manage, async (req, reply) => {
    const id = p(req);
    const d = parseBody(addItemSchema, req.body);
    reply.code(201);
    return addItem(id, d, req.user!.id);
  });
  // Поменять количество или комментарий — пока позиция не ушла на кухню
  r.put('/items/:itemId(^\\d+$)', manage, async (req) => {
    const itemId = p(req, 'itemId');
    return updateItem(itemId, parseBody(updateItemSchema, req.body));
  });
  r.post('/items/:itemId(^\\d+$)/cancel', manageOrPay, async (req) => {
    const itemId = p(req, 'itemId');
    return cancelItem(itemId, parseBody(cancelItemSchema, req.body), req.user!);
  });
  // «На кухню»: все новые позиции заказа уходят повару
  r.post('/orders/:id(^\\d+$)/send', manage, async (req) => sendToKitchen(p(req)));
  // Пересадить гостей за другой свободный стол
  r.post('/orders/:id(^\\d+$)/move', manage, async (req) => {
    const id = p(req);
    return moveOrder(id, parseBody(moveOrderSchema, req.body).tableId);
  });
  // Отменить заказ целиком: пустой — официант; с отправленными на кухню позициями — кассир или администратор с причиной
  r.post('/orders/:id(^\\d+$)/cancel', manageOrPay, async (req) => {
    const id = p(req);
    return cancelOrder(id, parseBody(cancelOrderSchema, req.body), req.user!);
  });
}
