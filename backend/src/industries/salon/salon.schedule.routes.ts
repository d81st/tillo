import { Router } from 'express';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { todayInBusinessTz } from '../../core/lib/clock.js';
import { isDate } from './salon.slots.js';
import { saveScheduleSchema, addDayOffSchema } from './salon.schedule.schema.js';
import { listMasters, listSchedules, saveSchedule, addDayOff, removeDayOff, slotsFor } from './salon.schedule.service.js';

export const scheduleRouter = Router();

// Мастера и их рабочее время на дату (по умолчанию — сегодня): кто работает, кто выходной, кто сейчас с клиентом

scheduleRouter.get(
  '/masters',
  asyncHandler(async (req, res) => {
    const date = isDate(req.query.date) ? req.query.date : todayInBusinessTz();
    res.json(await listMasters(date));
  }),
);

// Свободное время на дату: для записи кассиром и клиентом через бота

scheduleRouter.get(
  '/slots',
  requirePerm('visits.manage', 'visits.own'),
  asyncHandler(async (req, res) => {
    const q = req.query;
    res.json(
      await slotsFor({
        date: isDate(q.date) ? q.date : todayInBusinessTz(),
        masterId: q.masterId ? Number(q.masterId) : undefined,
        serviceIds: typeof q.serviceIds === 'string' && q.serviceIds ? q.serviceIds.split(',').map(Number) : [],
        durationMin: Number(q.durationMin) || 30,
        excludeVisitId: q.excludeVisitId ? Number(q.excludeVisitId) : undefined,
      }),
    );
  }),
);

scheduleRouter.get(
  '/schedules',
  asyncHandler(async (_req, res) => {
    res.json(await listSchedules());
  }),
);

// График мастера на неделю: 7 дней, у выходного часы пустые; custom: false — работать в часы салона

scheduleRouter.put(
  '/schedules/:userId(\\d+)',
  requirePerm('services.manage'),
  asyncHandler(async (req, res) => {
    const userId = parseId(req.params.userId);
    const b = parseBody(
      saveScheduleSchema,
      req.body,
    );
    res.json(await saveSchedule(userId, b, req.user!.id));
  }),
);

// Выходной, отпуск или другие часы на конкретную дату

scheduleRouter.post(
  '/day-offs',
  requirePerm('services.manage'),
  asyncHandler(async (req, res) => {
    const b = parseBody(
      addDayOffSchema,
      req.body,
    );
    if ((b.from === null) !== (b.to === null)) throw new HttpError(400, 'Укажите начало и конец или отметьте весь день', 'VALIDATION', 'from');
    if (b.from && b.to && b.to <= b.from) throw new HttpError(400, 'Конец позже начала', 'VALIDATION', 'to');
    if (b.day < todayInBusinessTz()) throw new HttpError(400, 'Эта дата уже прошла', 'VALIDATION', 'day');
    res.status(201).json(await addDayOff(b, req.user!.id));
  }),
);

scheduleRouter.delete(
  '/day-offs/:id(\\d+)',
  requirePerm('services.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await removeDayOff(id, req.user!.id));
  }),
);
