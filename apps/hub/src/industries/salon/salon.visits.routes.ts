import type { FastifyRequest } from 'fastify';
import type { NativeRouter } from '../../http/native.js';
import { HttpError, parseBody, parseId } from '../../middleware/errors.js';
import { assertPerm } from '../../middleware/auth.js';
import { todayInBusinessTz } from '../../core/lib/clock.js';
import { canAll, canSeeAll } from './salon.access.js';
import { createSchema, updateSchema, startVisitSchema, closeSchema, cancelVisitSchema } from './salon.visits.schema.js';
import { listVisits, getVisit, createVisit, updateVisit, startVisit, finishVisit, closeVisit, cancelVisit } from './salon.visits.service.js';

const p = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);

export function visitsRoutes(r: NativeRouter) {
  const work = { perms: ['visits.manage' as const, 'visits.own' as const] };

  // День салона: записи на этот день + живая очередь + кто сейчас у мастеров и ждёт оплаты
  r.get('/visits', {}, async (req) => {
    const user = req.user!;
    if (!canSeeAll(user)) assertPerm(user, 'visits.own', 'Недостаточно прав для этого действия');
    const d = (req.query as Record<string, unknown>).date;
    return listVisits(user, typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : todayInBusinessTz());
  });

  r.get('/visits/:id(^\\d+$)', {}, async (req) => getVisit(p(req), req.user!));

  // Записать к мастеру на время или поставить в живую очередь
  r.post('/visits', work, async (req, reply) => {
    const d = parseBody(createSchema, req.body);
    const user = req.user!;
    // Мастер записывает только к себе
    if (!canAll(user) && d.masterId !== user.id) throw new HttpError(403, 'Мастер записывает клиента только к себе', 'FORBIDDEN', 'masterId');
    const visit = await createVisit(d, user);
    reply.code(201);
    return visit;
  });

  // Поменять услуги, мастера, время, клиента — пока визит не оплачен
  r.put('/visits/:id(^\\d+$)', work, async (req) => {
    const id = p(req);
    return updateVisit(id, parseBody(updateSchema, req.body), req.user!);
  });

  // Клиент сел к мастеру: из записи или из очереди. Мастер из очереди «к любому» берёт клиента себе
  r.post('/visits/:id(^\\d+$)/start', work, async (req) => {
    const id = p(req);
    return startVisit(id, parseBody(startVisitSchema, req.body ?? {}), req.user!);
  });

  // Мастер закончил — клиент идёт платить
  r.post('/visits/:id(^\\d+$)/finish', work, async (req) => finishVisit(p(req), req.user!));

  // Оплата визита: услуги + товары − скидка; мастеру — процент от услуг
  r.post('/visits/:id(^\\d+$)/close', { perms: ['visits.pay'] }, async (req) => {
    const id = p(req);
    return closeVisit(id, parseBody(closeSchema, req.body, 'Укажите способ оплаты'), req.user!);
  });

  // Отмена записи / «не пришёл» — пока клиент не оплатил
  r.post('/visits/:id(^\\d+$)/cancel', work, async (req) => {
    const id = p(req);
    return cancelVisit(id, parseBody(cancelVisitSchema, req.body ?? {}), req.user!);
  });
}
