import { Router } from 'express';
import { requireModule } from '../../core/lib/modules.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { createRoomSchema, createStaySchema, createGroupSchema, checkInGroupSchema, checkoutSchema, prepaySchema, addChargeSchema, cancelStaySchema, seasonSchema } from './hotel.schema.js';
import { hotelBoard, createRoom, createStay, createGroup, checkInGroup, checkInOne, checkout, prepay, addCharge, listCharges, removeCharge, cancelStay, markRoomClean } from './hotel.service.js';
import { hideSeason, listSeasons, saveSeason } from './hotel.nights.js';

/**
 * Гостиница: номера и ночи. Гость — общий клиент, оплата — общая касса.
 * Ночь считается от даты заезда до даты выезда. Ранний выезд и задержка считаются по сегодняшней дате клуба.
 */
export const hotelRouter = Router();

hotelRouter.use(authRequired, requireModule('hotel'));

hotelRouter.get(
  '/board',
  requirePerm('hotel.manage', 'hotel.pay', 'reports.view'),
  asyncHandler(async (_req, res) => {
    res.json(await hotelBoard());
  }),
);

hotelRouter.get(
  '/seasons',
  requirePerm('hotel.manage', 'hotel.pay', 'reports.view'),
  asyncHandler(async (_req, res) => {
    res.json(await listSeasons());
  }),
);

hotelRouter.post(
  '/seasons',
  // Номера и сезонные цены — настройка: у владельца и администратора, как столы и тарифы клуба. Ресепшн (кассир) — нет
  requirePerm('settings.manage'),
  asyncHandler(async (req, res) => {
    res.status(201).json(await saveSeason(parseBody(seasonSchema, req.body)));
  }),
);

hotelRouter.post(
  '/seasons/:id(\\d+)/hide',
  // Номера и сезонные цены — настройка: у владельца и администратора, как столы и тарифы клуба. Ресепшн (кассир) — нет
  requirePerm('settings.manage'),
  asyncHandler(async (req, res) => {
    res.json(await hideSeason(parseId(req.params.id)));
  }),
);

hotelRouter.post(
  '/rooms',
  // Номера и сезонные цены — настройка: у владельца и администратора, как столы и тарифы клуба. Ресепшн (кассир) — нет
  requirePerm('settings.manage'),
  asyncHandler(async (req, res) => {
    const d = parseBody(
      createRoomSchema,
      req.body,
    );
    res.status(201).json(await createRoom(d, req.user!.id));
  }),
);

hotelRouter.post(
  '/stays',
  requirePerm('hotel.manage'),
  asyncHandler(async (req, res) => {
    const d = parseBody(
      createStaySchema,
      req.body,
    );
    if (d.departsOn <= d.arrivesOn) throw new HttpError(400, 'Дата выезда позже даты заезда', 'VALIDATION', 'departsOn');
    res.status(201).json(await createStay(d, req.user!.id));
  }),
);

hotelRouter.post(
  '/groups',
  requirePerm('hotel.manage'),
  asyncHandler(async (req, res) => {
    const d = parseBody(
      createGroupSchema,
      req.body,
    );
    res.status(201).json(await createGroup(d, req.user!.id));
  }),
);

hotelRouter.post(
  '/stays/check-in-group',
  requirePerm('hotel.manage'),
  asyncHandler(async (req, res) => {
    const { stayIds } = parseBody(checkInGroupSchema, req.body);
    res.json(await checkInGroup(stayIds));
  }),
);

hotelRouter.post(
  '/stays/:id(\\d+)/check-in',
  requirePerm('hotel.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await checkInOne(id));
  }),
);

hotelRouter.post(
  '/stays/:id(\\d+)/checkout',
  requirePerm('hotel.pay'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(checkoutSchema, req.body, 'Выберите способ оплаты');
    const user = req.user!;
    res.json(await checkout(id, b, user));
  }),
);

hotelRouter.post(
  '/stays/:id(\\d+)/prepay',
  requirePerm('hotel.pay'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(
      prepaySchema,
      req.body,
    );
    const user = req.user!;
    res.json(await prepay(id, b, user));
  }),
);

hotelRouter.post(
  '/stays/:id(\\d+)/charges',
  requirePerm('hotel.manage', 'hotel.pay'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    if (!req.user!.modules.includes('bar')) throw new HttpError(400, 'Мини-бар берёт товары из каталога. Включите направление «Каталог и склад».', 'MODULE_OFF');
    const d = parseBody(addChargeSchema, req.body);
    res.status(201).json(await addCharge(id, d, req.user!.id));
  }),
);

hotelRouter.get(
  '/stays/:id(\\d+)/charges',
  requirePerm('hotel.manage', 'hotel.pay', 'reports.view'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await listCharges(id));
  }),
);

/** Ошибочно записанный товар убирают до выезда — иначе счёт гостя и склад расходятся */

hotelRouter.delete(
  '/stays/:id(\\d+)/charges/:chargeId(\\d+)',
  requirePerm('hotel.manage', 'hotel.pay'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const chargeId = parseId(req.params.chargeId);
    res.json(await removeCharge(id, chargeId, req.user!.id));
  }),
);

hotelRouter.post(
  '/stays/:id(\\d+)/cancel',
  requirePerm('hotel.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    // Предоплату при отмене нельзя «потерять»: её возвращают (наличными или на карту) или оставляют клубу — решает сотрудник
    const b = parseBody(cancelStaySchema, req.body ?? {});
    const user = req.user!;
    res.json(await cancelStay(id, b, user));
  }),
);

hotelRouter.post(
  '/rooms/:id(\\d+)/clean',
  requirePerm('hotel.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await markRoomClean(id));
  }),
);
