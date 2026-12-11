import type { NativeRouter } from '../../http/native.js';
import { SEE } from './cafe.access.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { dateQuery, reservationCancelSchema, reservationSchema } from './cafe.reservations.schema.js';
import { arriveReservation, closeReservation, createReservation, dayReservations, updateReservation } from './cafe.reservations.service.js';

const id = (p: unknown) => parseId((p as { id: string }).id);

/** Брони столов: видят все, кто работает в зале; записывают официант, кассир, администратор */
export function reservationsRoutes(r: NativeRouter) {
  const write = { perms: ['orders.manage' as const, 'orders.pay' as const, 'tables.manage' as const] };
  r.get('/reservations', { perms: [...SEE, 'tables.manage'] }, async (req) =>
    dayReservations(parseBody(dateQuery, (req.query as Record<string, unknown>).date, 'Укажите дату')),
  );
  r.post('/reservations', write, async (req, reply) => {
    const d = parseBody(reservationSchema, req.body);
    reply.code(201);
    return createReservation(d, req.user!.id);
  });
  r.put('/reservations/:id(^\\d+$)', write, async (req) => updateReservation(id(req.params), parseBody(reservationSchema, req.body), req.user!.id));
  r.post('/reservations/:id(^\\d+$)/arrive', write, async (req) => arriveReservation(id(req.params), req.user!.id));
  r.post('/reservations/:id(^\\d+$)/cancel', write, async (req) =>
    closeReservation(id(req.params), 'cancelled', parseBody(reservationCancelSchema, req.body).reason, req.user!.id),
  );
  r.post('/reservations/:id(^\\d+$)/no-show', write, async (req) => closeReservation(id(req.params), 'no_show', '', req.user!.id));
}
