import { z } from 'zod';

export const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Время в формате ЧЧ:ММ');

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
