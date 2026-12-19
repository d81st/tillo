import { z } from 'zod';
import { customerRefSchema } from '../../../core/lib/customers.js';

export const BOOKING_MAX_MINUTES = 720;

export const BOOKING_MIN_MINUTES = 15;

export const bookingSchema = customerRefSchema.extend({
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

export const cancelBookingSchema = z.object({ reason: z.string().trim().min(3, 'Укажите причину отмены').max(200) });

export type BookingBody = z.infer<typeof bookingSchema>;
