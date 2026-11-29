import { Router } from 'express';
import { requireModule } from '../../core/lib/modules.js';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { cancelOrderSchema, createOrderSchema, payOrderSchema, shopOnlineSettingsSchema } from './shop.schema.js';
import { cancelOrder, createOrder, listOrders, payOrder } from './shop.service.js';
import { shopOnlineSettings, updateShopOnlineSettings } from './shop.online.service.js';

/**
 * Интернет-магазин: заказы из общего каталога.
 * Оплата становится обычной продажей — касса, склад и отчёты те же, что у кассы.
 */
export const shopRouter = Router();
shopRouter.use(authRequired, requireModule('shop'));

shopRouter.get(
  '/orders',
  requirePerm('shop.manage', 'shop.pay', 'reports.view'),
  asyncHandler(async (_req, res) => {
    res.json(await listOrders());
  }),
);

// Заказы из Telegram-бота: включены ли и ссылка для клиентов
shopRouter.get(
  '/settings',
  requirePerm('shop.manage', 'settings.manage', 'reports.view'),
  asyncHandler(async (_req, res) => {
    res.json(await shopOnlineSettings());
  }),
);

shopRouter.put(
  '/settings',
  requirePerm('settings.manage'),
  asyncHandler(async (req, res) => {
    res.json(await updateShopOnlineSettings(parseBody(shopOnlineSettingsSchema, req.body), req.user!));
  }),
);

shopRouter.post(
  '/orders',
  requirePerm('shop.manage'),
  asyncHandler(async (req, res) => {
    const d = parseBody(createOrderSchema, req.body);
    res.status(201).json(await createOrder(d, req.user!.id, req.user!.modules.includes('delivery')));
  }),
);

shopRouter.post(
  '/orders/:id(\\d+)/pay',
  requirePerm('shop.pay'),
  asyncHandler(async (req, res) => {
    const b = parseBody(payOrderSchema, req.body, 'Выберите способ оплаты');
    res.json(await payOrder(parseId(req.params.id), b, req.user!));
  }),
);

shopRouter.post(
  '/orders/:id(\\d+)/cancel',
  requirePerm('shop.manage', 'shop.pay'),
  asyncHandler(async (req, res) => {
    const b = parseBody(cancelOrderSchema, req.body ?? {});
    res.json(await cancelOrder(parseId(req.params.id), b, req.user!.id));
  }),
);
