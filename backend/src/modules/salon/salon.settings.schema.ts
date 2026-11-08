import { z } from 'zod';

export const updateSalonSettingsSchema = z.object({
  onlineBooking: z.boolean(),
  remindMin: z.union([z.literal(0), z.literal(60), z.literal(120), z.literal(180), z.literal(1440)]),
  daysAhead: z.number().int().min(1, 'От 1 дня').max(60, 'Не больше 60 дней'),
});
