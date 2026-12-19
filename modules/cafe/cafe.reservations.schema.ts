import { z } from 'zod';
import { customerRefSchema } from '@hub/kit';

/** Бронь стола: гость, сколько человек, когда и на сколько; стол можно назначить и позже */
export const reservationSchema = customerRefSchema.extend({
  tableId: z.number().int().positive().nullable().optional().default(null),
  guests: z.number().int().min(1, 'Гостей — от 1').max(100, 'Гостей — до 100').optional().default(2),
  startsAt: z.string().datetime({ offset: true, message: 'Укажите дату и время' }),
  minutes: z.number().int().min(30, 'Бронь — от 30 минут').max(720, 'Бронь — до 12 часов').optional().default(120),
  note: z.string().trim().max(300).optional().default(''),
});

const reservationCancelSchema = z.object({
  reason: z.string().trim().min(2, 'Укажите причину').max(200),
});

export const dateQuery = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата в формате ГГГГ-ММ-ДД');

const id = z.number().int().positive();

export const daySchema = z.object({ date: dateQuery });
export const saveReservationSchema = reservationSchema.extend({ id: id.optional() });
export const reservationIdSchema = z.object({ id });
export const cancelReservationSchema = reservationCancelSchema.extend({ id });
