import { Router } from 'express';
import { SEE } from './cafe.access.js';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { dateQuery, reservationCancelSchema, reservationSchema } from './cafe.reservations.schema.js';
import { arriveReservation, closeReservation, createReservation, dayReservations, updateReservation } from './cafe.reservations.service.js';

/** Брони столов: видят все, кто работает в зале; записывают официант, кассир, администратор */
export const reservationsRouter = Router();
const write = requirePerm('orders.manage', 'orders.pay', 'tables.manage');

reservationsRouter.get(
  '/reservations',
  requirePerm(...SEE, 'tables.manage'),
  asyncHandler(async (req, res) => {
    res.json(await dayReservations(parseBody(dateQuery, req.query.date, 'Укажите дату')));
  }),
);
reservationsRouter.post('/reservations', write, asyncHandler(async (req, res) => res.status(201).json(await createReservation(parseBody(reservationSchema, req.body), req.user!.id))));
reservationsRouter.put('/reservations/:id(\\d+)', write, asyncHandler(async (req, res) => res.json(await updateReservation(parseId(req.params.id), parseBody(reservationSchema, req.body), req.user!.id))));
reservationsRouter.post('/reservations/:id(\\d+)/arrive', write, asyncHandler(async (req, res) => res.json(await arriveReservation(parseId(req.params.id), req.user!.id))));
reservationsRouter.post(
  '/reservations/:id(\\d+)/cancel',
  write,
  asyncHandler(async (req, res) => res.json(await closeReservation(parseId(req.params.id), 'cancelled', parseBody(reservationCancelSchema, req.body).reason, req.user!.id))),
);
reservationsRouter.post('/reservations/:id(\\d+)/no-show', write, asyncHandler(async (req, res) => res.json(await closeReservation(parseId(req.params.id), 'no_show', '', req.user!.id))));
