import { fn } from '@hub/kit';
import { cancelOrderInputSchema, createOrderSchema, payOrderInputSchema, shopOnlineSettingsSchema } from './shop.schema.js';
import { cancelOrder, createOrder, listOrders, payOrder } from './shop.service.js';
import { shopOnlineSettings, updateShopOnlineSettings } from './shop.online.service.js';

/**
 * Серверные функции интернет-магазина (учебник, глава 16): заказы из общего каталога — от кассира и из Telegram-бота.
 * Оплата становится обычной продажей — касса, склад и отчёты те же, что у кассы. Права — те же, что у адресов /api/shop.
 */
const shop = fn.meta({ module: 'shop', live: ['shop'] });

export const shopFns = {
  /** Заказы магазина: ждут оплату, оплачены, отменены */
  orders: shop
    .meta({ perms: ['shop.manage', 'shop.pay', 'reports.view'] })
    .route({ method: 'GET' })
    .handler(() => listOrders()),
  /** Собрать заказ: самовывоз или доставка (с адресом — если включена «Доставка») */
  create: shop
    .meta({ perms: ['shop.manage'] })
    .input(createOrderSchema)
    .handler(({ input, context }) => createOrder(input, context.user.id, context.user.modules.includes('delivery'))),
  /** Принять оплату: заказ становится продажей, склад списывается */
  pay: shop
    .meta({ perms: ['shop.pay'], invalid: 'Выберите способ оплаты' })
    .input(payOrderInputSchema)
    .handler(({ input: { id, ...b }, context }) => payOrder(id, b, context.user)),
  /** Отменить заказ магазина */
  cancel: shop
    .meta({ perms: ['shop.manage', 'shop.pay'] })
    .input(cancelOrderInputSchema)
    .handler(({ input: { id, ...b }, context }) => cancelOrder(id, b, context.user.id)),
  /** Заказы из Telegram-бота: включены ли и ссылка для клиентов */
  settings: shop
    .meta({ perms: ['shop.manage', 'settings.manage', 'reports.view'] })
    .route({ method: 'GET' })
    .handler(() => shopOnlineSettings()),
  /** Сохранить настройки магазина */
  saveSettings: shop
    .meta({ perms: ['settings.manage'] })
    .input(shopOnlineSettingsSchema)
    .handler(({ input, context }) => updateShopOnlineSettings(input, context.user)),
};
