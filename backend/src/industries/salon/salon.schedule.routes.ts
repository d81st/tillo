import type { NativeRouter } from '../../http/native.js';
import { HttpError, parseBody, parseId } from '../../middleware/errors.js';
import { todayInBusinessTz } from '../../core/lib/clock.js';
import { isDate } from './salon.slots.js';
import { saveScheduleSchema, addDayOffSchema } from './salon.schedule.schema.js';
import { listMasters, listSchedules, saveSchedule, addDayOff, removeDayOff, slotsFor } from './salon.schedule.service.js';

type Query = Record<string, unknown>;

export function scheduleRoutes(r: NativeRouter) {
  const manage = { perms: ['services.manage' as const] };

  // Мастера и их рабочее время на дату (по умолчанию — сегодня): кто работает, кто выходной, кто сейчас с клиентом
  r.get('/masters', {}, async (req) => {
    const q = req.query as Query;
    return listMasters(isDate(q.date) ? q.date : todayInBusinessTz());
  });

  // Свободное время на дату: для записи кассиром и клиентом через бота
  r.get('/slots', { perms: ['visits.manage', 'visits.own'] }, async (req) => {
    const q = req.query as Query;
    return slotsFor({
      date: isDate(q.date) ? q.date : todayInBusinessTz(),
      masterId: q.masterId ? Number(q.masterId) : undefined,
      serviceIds: typeof q.serviceIds === 'string' && q.serviceIds ? q.serviceIds.split(',').map(Number) : [],
      durationMin: Number(q.durationMin) || 30,
      excludeVisitId: q.excludeVisitId ? Number(q.excludeVisitId) : undefined,
    });
  });

  r.get('/schedules', {}, async () => listSchedules());

  // График мастера на неделю: 7 дней, у выходного часы пустые; custom: false — работать в часы салона
  r.put('/schedules/:userId(^\\d+$)', manage, async (req) => {
    const userId = parseId((req.params as Record<string, string>).userId);
    const b = parseBody(saveScheduleSchema, req.body);
    return saveSchedule(userId, b, req.user!.id);
  });

  // Выходной, отпуск или другие часы на конкретную дату
  r.post('/day-offs', manage, async (req, reply) => {
    const b = parseBody(addDayOffSchema, req.body);
    if ((b.from === null) !== (b.to === null)) throw new HttpError(400, 'Укажите начало и конец или отметьте весь день', 'VALIDATION', 'from');
    if (b.from && b.to && b.to <= b.from) throw new HttpError(400, 'Конец позже начала', 'VALIDATION', 'to');
    if (b.day < todayInBusinessTz()) throw new HttpError(400, 'Эта дата уже прошла', 'VALIDATION', 'day');
    reply.code(201);
    return addDayOff(b, req.user!.id);
  });

  r.delete('/day-offs/:id(^\\d+$)', manage, async (req) => removeDayOff(parseId((req.params as Record<string, string>).id), req.user!.id));
}
