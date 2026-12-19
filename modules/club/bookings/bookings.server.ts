import { fn, todayInBusinessTz } from '@hub/kit';
import { bookingIdSchema, cancelSchema, customerIdSchema, daySchema, monthSchema, saveBookingSchema } from './bookings.schema.js';
import { cancelBooking, createBooking, customerBookings, dayBookings, listUpcoming, markNoShow, monthCounts, updateBooking } from './bookings.service.js';

/**
 * Серверные функции броней (учебник, глава 14). Записывают кассир и администратор (право bookings.manage), видят все,
 * у кого включены «Точки» и «Брони». Пересечение двух ожидаемых броней одной точки запрещает сама база.
 */
const bookings = fn.meta({ module: ['stations', 'bookings'], live: ['bookings'] });
const manage = bookings.meta({ perms: ['bookings.manage'] });

export const bookingsFns = {
  /** Брони на день клуба (по умолчанию сегодня) — все статусы, вместе со списком точек и настройками */
  day: bookings.route({ method: 'GET' }).input(daySchema).handler(({ input }) => dayBookings(input.date ?? todayInBusinessTz())),
  /** Ближайшие ожидаемые брони (12 часов) — пульт и карточки точек */
  upcoming: bookings.route({ method: 'GET' }).handler(() => listUpcoming()),
  /** Сколько броней в каждый день месяца — точки на мини-календаре */
  month: bookings.route({ method: 'GET' }).input(monthSchema).handler(({ input }) => monthCounts(input.month)),
  /** Брони клиента — для карточки: сколько раз бронировал, приходил, не приходил */
  ofCustomer: bookings.route({ method: 'GET' }).input(customerIdSchema).handler(({ input }) => customerBookings(input.customerId)),
  /** Записать новую бронь (без id) или изменить ожидаемую: время, точку, клиента, заметку */
  save: manage
    .meta({ invalid: 'Укажите точку, время и клиента' })
    .input(saveBookingSchema)
    .handler(({ input: { id, ...b }, context }) => (id ? updateBooking(id, b, context.user.id) : createBooking(b, context.user.id))),
  /** Отменить — с причиной (в истории клиента и в аудите) */
  cancel: manage.input(cancelSchema).handler(({ input, context }) => cancelBooking(input.id, input.reason, context.user.id)),
  /** Клиент не пришёл — отметить вручную (не раньше начала брони); стол освобождается */
  noShow: manage.input(bookingIdSchema).handler(({ input, context }) => markNoShow(input.id, context.user.id)),
};
