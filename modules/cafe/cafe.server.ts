import { can, fn, openFn, pool, rateLimit } from '@hub/kit';
import { SEE } from './cafe.access.js';
import { itemStatusInputSchema } from './cafe.kitchen.schema.js';
import { kitchenQueue, setItemStatus } from './cafe.kitchen.service.js';
import { guestMenuSchema } from './cafe.menu.schema.js';
import { menuLink, publicMenu, resetMenuLink } from './cafe.menu.service.js';
import { one } from './cafe.orders.model.js';
import {
  addItemInputSchema,
  cancelItemInputSchema,
  cancelOrderInputSchema,
  moveOrderInputSchema,
  openOrderSchema,
  orderIdSchema,
  updateItemInputSchema,
} from './cafe.orders.schema.js';
import { addItem, cancelItem, cancelOrder, hallBoard, moveOrder, openOrder, sendToKitchen, updateItem } from './cafe.orders.service.js';
import { payOrderInputSchema } from './cafe.pay.schema.js';
import { payOrder } from './cafe.pay.service.js';
import { cancelReservationSchema, daySchema, reservationIdSchema, saveReservationSchema } from './cafe.reservations.schema.js';
import { arriveReservation, closeReservation, createReservation, dayReservations, updateReservation } from './cafe.reservations.service.js';
import { updateCafeSettingsSchema } from './cafe.settings.schema.js';
import { getCafeSettings, updateCafeSettings } from './cafe.settings.service.js';
import { listTablesSchema, saveTableSchema } from './cafe.tables.schema.js';
import { createTable, listTables, updateTable } from './cafe.tables.service.js';
import { payoutSchema, waitersSchema } from './cafe.waiters.schema.js';
import { payoutTips, waitersReport } from './cafe.waiters.service.js';

/**
 * Серверные функции кафе (учебник, глава 15): зал со столами, заказы, кухня, оплата, брони, официанты, QR-меню.
 * Позиция заказа: new (у официанта) → sent (на кухне) → cooking → ready → served; отмена после кухни — с причиной.
 * Оплата превращает заказ в обычную продажу: касса смены, списание склада, отчёты — как у продаж бара.
 * Права — те же, что были у адресов /api/cafe.
 */
const cafe = fn.meta({ module: 'cafe', live: ['cafe'] });
/** Видят зал: официант, кассир, кухня, отчёты */
const see = cafe.meta({ perms: [...SEE] });
/** Ведут заказ: официант */
const manage = cafe.meta({ perms: ['orders.manage'] });
/** Отменить позицию или заказ: официант (до кухни) или кассир */
const manageOrPay = cafe.meta({ perms: ['orders.manage', 'orders.pay'] });
/** Брони: официант, кассир, администратор */
const book = cafe.meta({ perms: ['orders.manage', 'orders.pay', 'tables.manage'] });
/** Ссылка на QR-меню — у того, кто ведёт столы зала */
const menuAdmin = cafe.meta({ perms: ['tables.manage', 'settings.manage'] });

/** Меню гостя без входа: не чаще 60 раз в минуту с одного адреса */
const guestLimiter = rateLimit({ windowMs: 60_000, limit: 60, message: { error: 'Слишком много запросов', code: 'RATE_LIMIT' } });

export const cafeFns = {
  tables: {
    /** Столы зала; all — и выключенные (только тому, кто ведёт столы) */
    list: cafe
      .meta({ perms: [...SEE, 'tables.manage'] })
      .route({ method: 'GET' })
      .input(listTablesSchema)
      .handler(({ input, context }) => listTables(!!input.all && can(context.user, 'tables.manage'))),
    /** Новый стол (без id) или изменение */
    save: cafe
      .meta({ perms: ['tables.manage'] })
      .input(saveTableSchema)
      .handler(({ input: { id, ...t }, context }) => (id ? updateTable(id, t) : createTable(t, context.user.id))),
  },
  orders: {
    /** Зал: столы с открытыми заказами, заказы с собой, ближайшие брони */
    board: see.route({ method: 'GET' }).handler(() => hallBoard()),
    /** Заказ стола */
    get: see.route({ method: 'GET' }).input(orderIdSchema).handler(({ input }) => one(pool, input.id)),
    /** Новый заказ: на стол (за столом не должно быть открытого) или с собой */
    open: manage.input(openOrderSchema).handler(({ input, context }) => openOrder(input, context.user.id)),
    /** Позиция: цена — из меню на момент заказа; одинаковая новая позиция без комментария складывается */
    addItem: manage.input(addItemInputSchema).handler(({ input: { id, ...d }, context }) => addItem(id, d, context.user.id)),
    /** Количество или комментарий — пока позиция не ушла на кухню */
    updateItem: manage.input(updateItemInputSchema).handler(({ input: { itemId, ...d } }) => updateItem(itemId, d)),
    /** Отменить блюдо в заказе, с причиной */
    cancelItem: manageOrPay.input(cancelItemInputSchema).handler(({ input: { itemId, ...d }, context }) => cancelItem(itemId, d, context.user)),
    /** «На кухню»: все новые позиции заказа уходят повару */
    send: manage.input(orderIdSchema).handler(({ input }) => sendToKitchen(input.id)),
    /** Пересадить гостей за другой свободный стол */
    move: manage.input(moveOrderInputSchema).handler(({ input }) => moveOrder(input.id, input.tableId)),
    /** Отменить заказ целиком: пустой — официант; с отправленными на кухню позициями — кассир или администратор с причиной */
    cancel: manageOrPay.input(cancelOrderInputSchema).handler(({ input: { id, ...d }, context }) => cancelOrder(id, d, context.user)),
    /** Счёт: позиции → продажа со списанием склада, скидка с правом и лимитом, оплата через общий расчёт, чаевые */
    pay: cafe
      .meta({ perms: ['orders.pay'], invalid: 'Укажите способ оплаты' })
      .input(payOrderInputSchema)
      .handler(({ input: { id, ...b }, context }) => payOrder(id, b, context.user)),
  },
  kitchen: {
    /** Что готовить (по порядку отправки) и что готово, но ещё не забрали. Владелец и отчёты — только просмотр */
    queue: cafe
      .meta({ perms: ['kitchen.view', 'orders.manage', 'reports.view'] })
      .route({ method: 'GET' })
      .handler(() => kitchenQueue()),
    /** Повар — «готовлю» и «готово»; официант — «подано» (напитки — сразу, без кухни) */
    setStatus: cafe
      .meta({ perms: ['kitchen.view', 'orders.manage'] })
      .input(itemStatusInputSchema)
      .handler(({ input, context }) => setItemStatus(input.itemId, input.status, context.user)),
  },
  reservations: {
    /** Брони дня: видят все, кто работает в зале */
    day: cafe
      .meta({ perms: [...SEE, 'tables.manage'] })
      .route({ method: 'GET' })
      .input(daySchema)
      .handler(({ input }) => dayReservations(input.date)),
    /** Новая бронь (без id) или изменение */
    save: book
      .input(saveReservationSchema)
      .handler(({ input: { id, ...d }, context }) => (id ? updateReservation(id, d, context.user.id) : createReservation(d, context.user.id))),
    /** Гость пришёл — бронь становится открытым заказом за столом */
    arrive: book.input(reservationIdSchema).handler(({ input, context }) => arriveReservation(input.id, context.user.id)),
    /** Отменить бронь стола */
    cancel: book.input(cancelReservationSchema).handler(({ input, context }) => closeReservation(input.id, 'cancelled', input.reason, context.user.id)),
    /** Гость не пришёл */
    noShow: book.input(reservationIdSchema).handler(({ input, context }) => closeReservation(input.id, 'no_show', '', context.user.id)),
  },
  waiters: {
    /** Отчёт по официантам: управляющему — все, официанту — только своя строка (сколько заработал чаевых) */
    report: cafe
      .meta({ perms: ['reports.view', 'orders.manage'], invalid: 'Укажите период' })
      .route({ method: 'GET' })
      .input(waitersSchema)
      .handler(({ input, context }) => waitersReport(input.from, input.to, can(context.user, 'reports.view') ? null : context.user.id)),
    /** Выдать чаевые из кассы — кассир или администратор смены */
    payoutTips: cafe
      .meta({ perms: ['shift.close'] })
      .input(payoutSchema)
      .handler(({ input, context }) => payoutTips(input.userId, input.amount, context.user)),
  },
  settings: {
    /** Настройки кафе: обслуживание, чаевые */
    get: cafe
      .meta({ perms: [...SEE, 'tables.manage'] })
      .route({ method: 'GET' })
      .handler(() => getCafeSettings()),
    /** Сохранить настройки кафе */
    save: cafe
      .meta({ perms: ['settings.manage', 'tables.manage'] })
      .input(updateCafeSettingsSchema)
      .handler(({ input, context }) => updateCafeSettings(input, context.user)),
  },
  menu: {
    /** Ссылка на QR-меню заведения */
    link: menuAdmin.route({ method: 'GET' }).handler(() => menuLink()),
    /** Новый код: старые QR перестают открываться */
    resetLink: menuAdmin.handler(({ context }) => resetMenuLink(context.user)),
    /** Меню для гостя по QR — без входа; ответ можно держать в кэше минуту */
    guest: openFn
      .meta({ rateLimit: guestLimiter })
      .route({ method: 'GET' })
      .input(guestMenuSchema)
      .handler(({ input, context }) => {
        context.reply.header('Cache-Control', 'public, max-age=60');
        return publicMenu(input.token, input.table ?? null);
      }),
  },
};
