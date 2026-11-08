import { z } from 'zod';

export const updateCafeSettingsSchema = z.object({ servicePct: z.number().min(0, 'От 0%').max(30, 'Не больше 30%') });
