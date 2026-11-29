import { Router } from 'express';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { assertPerm, requirePerm } from '../../middleware/auth.js';
import { todayInBusinessTz } from '../../core/lib/clock.js';
import { canAll, canSeeAll } from './salon.access.js';
import { createSchema, updateSchema, startVisitSchema, closeSchema, cancelVisitSchema } from './salon.visits.schema.js';
import { listVisits, getVisit, createVisit, updateVisit, startVisit, finishVisit, closeVisit, cancelVisit } from './salon.visits.service.js';

export const visitsRouter = Router();

// День салона: записи на этот день + живая очередь + кто сейчас у мастеров и ждёт оплаты

visitsRouter.get(
  '/visits',
  asyncHandler(async (req, res) => {
    const user = req.user!;
    if (!canSeeAll(user)) assertPerm(user, 'visits.own', 'Недостаточно прав для этого действия');
    const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : todayInBusinessTz();
    res.json(await listVisits(user, date));
  }),
);

visitsRouter.get(
  '/visits/:id(\\d+)',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await getVisit(id, req.user!));
  }),
);

// Записать к мастеру на время или поставить в живую очередь

visitsRouter.post(
  '/visits',
  requirePerm('visits.manage', 'visits.own'),
  asyncHandler(async (req, res) => {
    const d = parseBody(createSchema, req.body);
    const user = req.user!;
    // Мастер записывает только к себе
    if (!canAll(user) && d.masterId !== user.id) throw new HttpError(403, 'Мастер записывает клиента только к себе', 'FORBIDDEN', 'masterId');
    res.status(201).json(await createVisit(d, user));
  }),
);

// Поменять услуги, мастера, время, клиента — пока визит не оплачен

visitsRouter.put(
  '/visits/:id(\\d+)',
  requirePerm('visits.manage', 'visits.own'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const d = parseBody(updateSchema, req.body);
    const user = req.user!;
    res.json(await updateVisit(id, d, user));
  }),
);

// Клиент сел к мастеру: из записи или из очереди. Мастер из очереди «к любому» берёт клиента себе

visitsRouter.post(
  '/visits/:id(\\d+)/start',
  requirePerm('visits.manage', 'visits.own'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(startVisitSchema, req.body ?? {});
    const user = req.user!;
    res.json(await startVisit(id, b, user));
  }),
);

// Мастер закончил — клиент идёт платить

visitsRouter.post(
  '/visits/:id(\\d+)/finish',
  requirePerm('visits.manage', 'visits.own'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await finishVisit(id, req.user!));
  }),
);

// Оплата визита: услуги + товары − скидка; мастеру — процент от услуг

visitsRouter.post(
  '/visits/:id(\\d+)/close',
  requirePerm('visits.pay'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(closeSchema, req.body, 'Укажите способ оплаты');
    const user = req.user!;
    res.json(await closeVisit(id, b, user));
  }),
);

// Отмена записи / «не пришёл» — пока клиент не оплатил

visitsRouter.post(
  '/visits/:id(\\d+)/cancel',
  requirePerm('visits.manage', 'visits.own'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(cancelVisitSchema, req.body ?? {});
    const user = req.user!;
    res.json(await cancelVisit(id, b, user));
  }),
);
