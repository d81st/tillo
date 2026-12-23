import { fn, HttpError } from '@hub/kit';
import {
  addChargeInputSchema,
  cancelStayInputSchema,
  checkInGroupSchema,
  checkoutInputSchema,
  createGroupSchema,
  createRoomSchema,
  createStaySchema,
  prepayInputSchema,
  removeChargeSchema,
  roomIdSchema,
  seasonIdSchema,
  seasonSchema,
  stayIdSchema,
  unpayStaySchema,
} from './hotel.schema.js';
import { addCharge, cancelStay, checkInGroup, checkInOne, checkout, createGroup, createRoom, createStay, hotelBoard, listCharges, markRoomClean, prepay, removeCharge, returnToRoom, unpayStay } from './hotel.service.js';
import { hideSeason, listSeasons, saveSeason } from './hotel.nights.js';

/**
 * Серверные функции гостиницы (учебник, глава 17): номера и ночи. Гость — общий клиент, оплата — общая касса.
 * Ночь считается от даты заезда до даты выезда; ранний выезд и задержка — по сегодняшней дате бизнеса.
 * Права — те же, что у адресов /api/hotel.
 */
const hotel = fn.meta({ module: 'hotel', live: ['hotel'] });
/** Видят шахматку: ресепшн, кассир, отчёты */
const view = hotel.meta({ perms: ['hotel.manage', 'hotel.pay', 'reports.view'] });
/** Номера и сезонные цены — настройка: у владельца и администратора, как столы и тарифы клуба. Ресепшн — нет */
const setup = hotel.meta({ perms: ['settings.manage'] });
/** Брони, заезд, отмена, уборка — ресепшн */
const manage = hotel.meta({ perms: ['hotel.manage'] });
/** Деньги: предоплата и выезд с оплатой — кассир */
const payDesk = hotel.meta({ perms: ['hotel.pay'] });
/** Мини-бар на номер — ресепшн или кассир */
const desk = hotel.meta({ perms: ['hotel.manage', 'hotel.pay'] });

export const hotelFns = {
  /** Шахматка: номера, брони и проживающие, счёт каждого — сейчас и при выезде сегодня */
  board: view.route({ method: 'GET' }).handler(() => hotelBoard()),
  seasons: {
    /** Сезоны и их цены */
    list: view.route({ method: 'GET' }).handler(() => listSeasons()),
    /** Создать сезон (без id) или изменить */
    save: setup.input(seasonSchema).handler(({ input }) => saveSeason(input)),
    /** Снять сезон: новые брони по нему не считаются, созданные — не меняются */
    hide: setup.input(seasonIdSchema).handler(({ input }) => hideSeason(input.id)),
  },
  rooms: {
    /** Новый номер */
    create: setup.input(createRoomSchema).handler(({ input, context }) => createRoom(input, context.user.id)),
    /** Номер убран — снова свободен */
    clean: manage.input(roomIdSchema).handler(({ input }) => markRoomClean(input.id)),
  },
  stays: {
    /** Бронь или заезд сразу (checkIn): номер на даты свободен, ночи посчитаны по ценам и сезонам */
    create: manage.input(createStaySchema).handler(({ input, context }) => {
      if (input.departsOn <= input.arrivesOn) throw new HttpError(400, 'Дата выезда позже даты заезда', 'VALIDATION', 'departsOn');
      return createStay(input, context.user.id);
    }),
    /** Группа: несколько номеров на одни даты одним действием */
    createGroup: manage.input(createGroupSchema).handler(({ input, context }) => createGroup(input, context.user.id)),
    /** Заселить группу */
    checkInGroup: manage.input(checkInGroupSchema).handler(({ input }) => checkInGroup(input.stayIds)),
    /** Заселить гостя по брони */
    checkIn: manage.input(stayIdSchema).handler(({ input }) => checkInOne(input.id)),
    /** Выезд с оплатой: ночи по сегодняшнюю дату, мини-бар, предоплата — к оплате или к возврату */
    checkout: payDesk
      .meta({ invalid: 'Выберите способ оплаты' })
      .input(checkoutInputSchema)
      .handler(({ input: { id, ...b }, context }) => checkout(id, b, context.user)),
    /** Отменить оплату выезда: деньги, баллы и склад — обратно, счёт снова ждёт оплаты. Пока смена не сдана */
    unpay: hotel.meta({ perms: ['hotel.void'] }).input(unpayStaySchema).handler(({ input, context }) => unpayStay(input.id, input.reason, context.user)),
    /** Выселили по ошибке: вернуть гостя в его номер, если туда ещё никого не заселили */
    returnToRoom: manage.input(stayIdSchema).handler(({ input, context }) => returnToRoom(input.id, context.user.id)),
    /** Принять предоплату за проживание */
    prepay: payDesk.input(prepayInputSchema).handler(({ input: { id, ...b }, context }) => prepay(id, b, context.user)),
    /** Отмена: предоплату возвращают (наличными или на карту) или оставляют — решает сотрудник, «потерять» нельзя */
    cancel: manage.input(cancelStayInputSchema).handler(({ input: { id, ...b }, context }) => cancelStay(id, b, context.user)),
    /** Услуги, записанные на номер */
    charges: view.route({ method: 'GET' }).input(stayIdSchema).handler(({ input }) => listCharges(input.id)),
    /** Мини-бар: товар из каталога на счёт номера (нужен «Каталог и склад») */
    addCharge: desk.input(addChargeInputSchema).handler(({ input: { id, ...d }, context }) => {
      if (!context.user.modules.includes('bar')) throw new HttpError(400, 'Мини-бар берёт товары из каталога. Включите направление «Каталог и склад».', 'MODULE_OFF');
      return addCharge(id, d, context.user.id);
    }),
    /** Ошибочно записанный товар убирают до выезда — иначе счёт гостя и склад расходятся */
    removeCharge: desk.input(removeChargeSchema).handler(({ input, context }) => removeCharge(input.id, input.chargeId, context.user.id)),
  },
};
