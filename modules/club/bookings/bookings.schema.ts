import { z } from 'zod';
import { customerRefSchema } from '@hub/kit';

const BOOKING_MAX_MINUTES = 720;

export const BOOKING_MIN_MINUTES = 15;

const bookingSchema = customerRefSchema.extend({
  stationId: z.number().int(),
  // Точный момент начала (ISO): телефон переводит введённые дату и время сам — как и показывает их
  startsAt: z.string().datetime({ offset: true, message: 'Укажите дату и время начала' }),
  minutes: z
    .number()
    .int()
    .min(BOOKING_MIN_MINUTES, `Бронь — от ${BOOKING_MIN_MINUTES} минут`)
    .max(BOOKING_MAX_MINUTES, `Бронь — не дольше ${BOOKING_MAX_MINUTES / 60} часов`)
    .optional(),
  /** Без лимита (VIP): стол держится до закрытия клуба, оплата по факту */
  unlimited: z.boolean().optional().default(false),
  playersCount: z.number().int().min(1).max(20).nullable().optional(),
  note: z.string().trim().max(300).optional().default(''),
});

const cancelBookingSchema = z.object({ reason: z.string().trim().min(3, 'Укажите причину отмены').max(200) });

export type BookingBody = z.infer<typeof bookingSchema>;

const id = z.number().int().positive();
/** Изменить (с id) или записать новую */
export const saveBookingSchema = bookingSchema.extend({ id: id.optional() });
export const cancelSchema = cancelBookingSchema.extend({ id });
export const bookingIdSchema = z.object({ id });
export const daySchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Неверная дата').optional() });
export const monthSchema = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Укажите месяц в формате YYYY-MM') });
export const customerIdSchema = z.object({ customerId: id });
