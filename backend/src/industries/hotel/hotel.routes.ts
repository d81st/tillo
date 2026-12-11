import type { FastifyRequest } from 'fastify';
import type { NativeRoutes } from '../../http/native.js';
import { HttpError, parseBody, parseId } from '../../middleware/errors.js';
import { createRoomSchema, createStaySchema, createGroupSchema, checkInGroupSchema, checkoutSchema, prepaySchema, addChargeSchema, cancelStaySchema, seasonSchema } from './hotel.schema.js';
import { hotelBoard, createRoom, createStay, createGroup, checkInGroup, checkInOne, checkout, prepay, addCharge, listCharges, removeCharge, cancelStay, markRoomClean } from './hotel.service.js';
import { hideSeason, listSeasons, saveSeason } from './hotel.nights.js';

const p = (req: FastifyRequest, name = 'id') => parseId((req.params as Record<string, string>)[name]);

/**
 * Гостиница: номера и ночи. Гость — общий клиент, оплата — общая касса.
 * Ночь считается от даты заезда до даты выезда. Ранний выезд и задержка считаются по сегодняшней дате клуба.
 * Родные маршруты Fastify.
 */
export const hotelRoutes: NativeRoutes = (r) => {
  const m = { module: 'hotel' } as const;
  const view = { ...m, perms: ['hotel.manage' as const, 'hotel.pay' as const, 'reports.view' as const] };
  // Номера и сезонные цены — настройка: у владельца и администратора, как столы и тарифы клуба. Ресепшн (кассир) — нет
  const setup = { ...m, perms: ['settings.manage' as const] };
  const manage = { ...m, perms: ['hotel.manage' as const] };
  const payDesk = { ...m, perms: ['hotel.pay' as const] };
  const desk = { ...m, perms: ['hotel.manage' as const, 'hotel.pay' as const] };

  r.get('/board', view, async () => hotelBoard());
  r.get('/seasons', view, async () => listSeasons());
  r.post('/seasons', setup, async (req, reply) => {
    const d = parseBody(seasonSchema, req.body);
    reply.code(201);
    return saveSeason(d);
  });
  r.post('/seasons/:id(^\\d+$)/hide', setup, async (req) => hideSeason(p(req)));
  r.post('/rooms', setup, async (req, reply) => {
    const d = parseBody(createRoomSchema, req.body);
    reply.code(201);
    return createRoom(d, req.user!.id);
  });
  r.post('/stays', manage, async (req, reply) => {
    const d = parseBody(createStaySchema, req.body);
    if (d.departsOn <= d.arrivesOn) throw new HttpError(400, 'Дата выезда позже даты заезда', 'VALIDATION', 'departsOn');
    reply.code(201);
    return createStay(d, req.user!.id);
  });
  r.post('/groups', manage, async (req, reply) => {
    const d = parseBody(createGroupSchema, req.body);
    reply.code(201);
    return createGroup(d, req.user!.id);
  });
  r.post('/stays/check-in-group', manage, async (req) => checkInGroup(parseBody(checkInGroupSchema, req.body).stayIds));
  r.post('/stays/:id(^\\d+$)/check-in', manage, async (req) => checkInOne(p(req)));
  r.post('/stays/:id(^\\d+$)/checkout', payDesk, async (req) => {
    const stayId = p(req);
    return checkout(stayId, parseBody(checkoutSchema, req.body, 'Выберите способ оплаты'), req.user!);
  });
  r.post('/stays/:id(^\\d+$)/prepay', payDesk, async (req) => {
    const stayId = p(req);
    return prepay(stayId, parseBody(prepaySchema, req.body), req.user!);
  });
  r.post('/stays/:id(^\\d+$)/charges', desk, async (req, reply) => {
    const stayId = p(req);
    if (!req.user!.modules.includes('bar')) throw new HttpError(400, 'Мини-бар берёт товары из каталога. Включите направление «Каталог и склад».', 'MODULE_OFF');
    const d = parseBody(addChargeSchema, req.body);
    reply.code(201);
    return addCharge(stayId, d, req.user!.id);
  });
  r.get('/stays/:id(^\\d+$)/charges', view, async (req) => listCharges(p(req)));
  /** Ошибочно записанный товар убирают до выезда — иначе счёт гостя и склад расходятся */
  r.delete('/stays/:id(^\\d+$)/charges/:chargeId(^\\d+$)', desk, async (req) => {
    const stayId = p(req);
    return removeCharge(stayId, p(req, 'chargeId'), req.user!.id);
  });
  r.post('/stays/:id(^\\d+$)/cancel', manage, async (req) => {
    const stayId = p(req);
    // Предоплату при отмене нельзя «потерять»: её возвращают (наличными или на карту) или оставляют клубу — решает сотрудник
    return cancelStay(stayId, parseBody(cancelStaySchema, req.body), req.user!);
  });
  r.post('/rooms/:id(^\\d+$)/clean', manage, async (req) => markRoomClean(p(req)));
};
