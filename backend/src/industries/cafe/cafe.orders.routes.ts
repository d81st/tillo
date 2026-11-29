import { Router } from 'express';
import { SEE } from './cafe.access.js';
import { pool } from '../../db/pool.js';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { one } from './cafe.orders.model.js';
import { openOrderSchema, addItemSchema, updateItemSchema, cancelItemSchema, moveOrderSchema, cancelOrderSchema } from './cafe.orders.schema.js';
import { hallBoard, getOrder, openOrder, addItem, updateItem, cancelItem, sendToKitchen, moveOrder, cancelOrder } from './cafe.orders.service.js';

export const ordersRouter = Router();

// Зал: столы с открытыми заказами и заказы с собой

ordersRouter.get(
  '/board',
  requirePerm(...SEE),
  asyncHandler(async (_req, res) => {
    res.json(await hallBoard());
  }),
);

ordersRouter.get(
  '/orders/:id(\\d+)',
  requirePerm(...SEE),
  asyncHandler(async (req, res) => {
    res.json(await one(pool, parseId(req.params.id)));
    res.json(await getOrder());
  }),
);

// Новый заказ: на стол (за столом не должно быть открытого) или с собой

ordersRouter.post(
  '/orders',
  requirePerm('orders.manage'),
  asyncHandler(async (req, res) => {
    const d = parseBody(
      openOrderSchema,
      req.body,
    );
    res.status(201).json(await openOrder(d, req.user!.id));
  }),
);

// Добавить позицию: цена — из меню на момент заказа; одинаковая новая позиция без комментария складывается

ordersRouter.post(
  '/orders/:id(\\d+)/items',
  requirePerm('orders.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const d = parseBody(
      addItemSchema,
      req.body,
    );
    res.status(201).json(await addItem(id, d, req.user!.id));
  }),
);

// Поменять количество или комментарий — пока позиция не ушла на кухню

ordersRouter.put(
  '/items/:itemId(\\d+)',
  requirePerm('orders.manage'),
  asyncHandler(async (req, res) => {
    const itemId = parseId(req.params.itemId);
    const d = parseBody(updateItemSchema, req.body);
    res.json(await updateItem(itemId, d));
  }),
);

ordersRouter.post(
  '/items/:itemId(\\d+)/cancel',
  requirePerm('orders.manage', 'orders.pay'),
  asyncHandler(async (req, res) => {
    const itemId = parseId(req.params.itemId);
    const b = parseBody(cancelItemSchema, req.body ?? {});
    res.json(await cancelItem(itemId, b, req.user!));
  }),
);

// «На кухню»: все новые позиции заказа уходят повару

ordersRouter.post(
  '/orders/:id(\\d+)/send',
  requirePerm('orders.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await sendToKitchen(id));
  }),
);

// Пересадить гостей за другой свободный стол

ordersRouter.post(
  '/orders/:id(\\d+)/move',
  requirePerm('orders.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { tableId } = parseBody(moveOrderSchema, req.body);
    res.json(await moveOrder(id, tableId));
  }),
);

// Отменить заказ целиком: пустой — официант; с отправленными на кухню позициями — кассир или администратор с причиной

ordersRouter.post(
  '/orders/:id(\\d+)/cancel',
  requirePerm('orders.manage', 'orders.pay'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(cancelOrderSchema, req.body ?? {});
    res.json(await cancelOrder(id, b, req.user!));
  }),
);
