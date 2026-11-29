import { Router } from 'express';
import { HttpError, asyncHandler, parseBody, parseId } from '../../../middleware/errors.js';
import { authRequired, requirePerm } from '../../../middleware/auth.js';
import { requireModule } from '../../../core/lib/modules.js';
import { todayInBusinessTz } from '../../../core/lib/clock.js';
import { bookingSchema, cancelBookingSchema } from './bookings.schema.js';
import { dayBookings, listUpcoming, monthCounts, customerBookings, createBooking, updateBooking, cancelBooking, markNoShow } from './bookings.service.js';

/**
 * Брони точек. Записывают кассир и администратор (право bookings.manage), владелец видит все брони.
 * Пересечение двух ожидаемых броней одной точки запрещает сама база (bookings_no_overlap).
 */
export const bookingsRouter = Router();

bookingsRouter.use(authRequired, requireModule('stations'), requireModule('bookings'));

// Брони на день клуба: ?date=YYYY-MM-DD (по умолчанию сегодня) — все статусы, вместе со списком точек

bookingsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const date = typeof req.query.date === 'string' && req.query.date ? req.query.date : todayInBusinessTz();
    res.json(await dayBookings(date));
  }),
);

// Ближайшие ожидаемые брони (12 часов) — пульт и карточки точек

bookingsRouter.get(
  '/upcoming',
  asyncHandler(async (_req, res) => {
    res.json(await listUpcoming());
  }),
);

// Брони клиента — для карточки: сколько раз бронировал, приходил, не приходил
// Сколько броней в каждый день месяца — точки на мини-календаре

bookingsRouter.get(
  '/month',
  asyncHandler(async (req, res) => {
    const month = typeof req.query.month === 'string' ? req.query.month : '';
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, 'Укажите месяц в формате YYYY-MM');
    res.json(await monthCounts(month));
  }),
);

bookingsRouter.get(
  '/customers/:id(\\d+)',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await customerBookings(id));
  }),
);

// Новая бронь

bookingsRouter.post(
  '/',
  requirePerm('bookings.manage'),
  asyncHandler(async (req, res) => {
    const b = parseBody(bookingSchema, req.body, 'Укажите точку, время и клиента');
    res.status(201).json(await createBooking(b, req.user!.id));
  }),
);

// Изменить ожидаемую бронь: время, точку, клиента, заметку

bookingsRouter.put(
  '/:id(\\d+)',
  requirePerm('bookings.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(bookingSchema, req.body, 'Укажите точку, время и клиента');
    res.json(await updateBooking(id, b, req.user!.id));
  }),
);

// Отменить бронь — с причиной (в истории клиента и в аудите)

bookingsRouter.post(
  '/:id(\\d+)/cancel',
  requirePerm('bookings.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { reason } = parseBody(cancelBookingSchema, req.body);
    res.json(await cancelBooking(id, reason, req.user!.id));
  }),
);

// Клиент не пришёл — отметить вручную (не раньше начала брони); стол освобождается

bookingsRouter.post(
  '/:id(\\d+)/no-show',
  requirePerm('bookings.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await markNoShow(id, req.user!.id));
  }),
);
