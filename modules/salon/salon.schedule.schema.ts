import { z } from 'zod';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Время в формате ЧЧ:ММ');

export const saveScheduleSchema = z.object({
  custom: z.boolean(),
  week: z
    .array(z.object({ dow: z.number().int().min(1).max(7), from: hhmm.nullable(), to: hhmm.nullable() }))
    .max(7)
    .default([]),
});

export const addDayOffSchema = z.object({
  userId: z.number().int(),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Выберите дату'),
  toDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  from: hhmm.nullable().optional().default(null),
  to: hhmm.nullable().optional().default(null),
  note: z.string().trim().max(80).optional().default(''),
});

const id = z.number().int().positive();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата в формате ГГГГ-ММ-ДД');

export const mastersDaySchema = z.object({ date: day.optional() });
/** Свободное время: дата, мастер (или любой), услуги или длительность, визит, который переносим */
export const slotsSchema = z.object({
  date: day.optional(),
  masterId: id.optional(),
  serviceIds: z.array(id).max(20).optional(),
  durationMin: z.number().int().min(5).max(720).optional(),
  excludeVisitId: id.optional(),
});
export const saveScheduleInputSchema = saveScheduleSchema.extend({ userId: id });
export const dayOffIdSchema = z.object({ id });
