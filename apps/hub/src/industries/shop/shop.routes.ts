import type { NativeRoutes } from '../../http/native.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { cancelOrderSchema, createOrderSchema, payOrderSchema, shopOnlineSettingsSchema } from './shop.schema.js';
import { cancelOrder, createOrder, listOrders, payOrder } from './shop.service.js';
import { shopOnlineSettings, updateShopOnlineSettings } from './shop.online.service.js';

const id = (p: unknown) => parseId((p as { id: string }).id);

/**
 * Интернет-магазин: заказы из общего каталога.
 * Оплата становится обычной продажей — касса, склад и отчёты те же, что у кассы. Родные маршруты Fastify.
 */
export const shopRoutes: NativeRoutes = (r) => {
  const m = { module: 'shop' } as const;
  r.get('/orders', { ...m, perms: ['shop.manage', 'shop.pay', 'reports.view'] }, async () => listOrders());
  // Заказы из Telegram-бота: включены ли и ссылка для клиентов
  r.get('/settings', { ...m, perms: ['shop.manage', 'settings.manage', 'reports.view'] }, async () => shopOnlineSettings());
  r.put('/settings', { ...m, perms: ['settings.manage'] }, async (req) => updateShopOnlineSettings(parseBody(shopOnlineSettingsSchema, req.body), req.user!));
  r.post('/orders', { ...m, perms: ['shop.manage'] }, async (req, reply) => {
    const d = parseBody(createOrderSchema, req.body);
    reply.code(201);
    return createOrder(d, req.user!.id, req.user!.modules.includes('delivery'));
  });
  r.post('/orders/:id(^\\d+$)/pay', { ...m, perms: ['shop.pay'] }, async (req) => {
    const b = parseBody(payOrderSchema, req.body, 'Выберите способ оплаты');
    return payOrder(id(req.params), b, req.user!);
  });
  r.post('/orders/:id(^\\d+$)/cancel', { ...m, perms: ['shop.manage', 'shop.pay'] }, async (req) => {
    const b = parseBody(cancelOrderSchema, req.body);
    return cancelOrder(id(req.params), b, req.user!.id);
  });
};
