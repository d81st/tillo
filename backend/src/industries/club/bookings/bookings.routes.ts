import type { FastifyRequest } from 'fastify';
import { withDefaults, type NativeRoutes, type RouteOptions } from '../../../http/native.js';
import { HttpError, parseBody, parseId } from '../../../middleware/errors.js';
import { todayInBusinessTz } from '../../../core/lib/clock.js';
import { bookingSchema, cancelBookingSchema } from './bookings.schema.js';
import { dayBookings, listUpcoming, monthCounts, customerBookings, createBooking, updateBooking, cancelBooking, markNoShow } from './bookings.service.js';

const id = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);
const query = (req: FastifyRequest) => req.query as Record<string, unknown>;
const MANAGE: RouteOptions = { perms: ['bookings.manage'] };
const NEED = 'Укажите точку, время и клиента';

/**
 * Брони точек. Записывают кассир и администратор (право bookings.manage), владелец видит все брони.
 * Пересечение двух ожидаемых броней одной точки запрещает сама база (bookings_no_overlap). Родные маршруты Fastify.
 */
export const bookingsRoutes: NativeRoutes = (root) => {
  const r = withDefaults(root, { module: ['stations', 'bookings'] });

  // Брони на день клуба: ?date=YYYY-MM-DD (по умолчанию сегодня) — все статусы, вместе со списком точек
  r.get('/', {}, async (req) => {
    const date = query(req).date;
    return dayBookings(typeof date === 'string' && date ? date : todayInBusinessTz());
  });
  // Ближайшие ожидаемые брони (12 часов) — пульт и карточки точек
  r.get('/upcoming', {}, async () => listUpcoming());
  // Сколько броней в каждый день месяца — точки на мини-календаре
  r.get('/month', {}, async (req) => {
    const m = query(req).month;
    const month = typeof m === 'string' ? m : '';
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, 'Укажите месяц в формате YYYY-MM');
    return monthCounts(month);
  });
  // Брони клиента — для карточки: сколько раз бронировал, приходил, не приходил
  r.get('/customers/:id(^\\d+$)', {}, async (req) => customerBookings(id(req)));

  // Новая бронь
  r.post('/', MANAGE, async (req, reply) => {
    const out = await createBooking(parseBody(bookingSchema, req.body, NEED), req.user!.id);
    reply.code(201);
    return out;
  });
  // Изменить ожидаемую бронь: время, точку, клиента, заметку
  r.put('/:id(^\\d+$)', MANAGE, async (req) => updateBooking(id(req), parseBody(bookingSchema, req.body, NEED), req.user!.id));
  // Отменить бронь — с причиной (в истории клиента и в аудите)
  r.post('/:id(^\\d+$)/cancel', MANAGE, async (req) => cancelBooking(id(req), parseBody(cancelBookingSchema, req.body).reason, req.user!.id));
  // Клиент не пришёл — отметить вручную (не раньше начала брони); стол освобождается
  r.post('/:id(^\\d+$)/no-show', MANAGE, async (req) => markNoShow(id(req), req.user!.id));
};
