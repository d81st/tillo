import { z } from 'zod';

export const markRemindedSchema = z.object({
  channel: z.enum(['call', 'sms', 'other']).default('call'),
  outcome: z.enum(['no_answer', 'today', 'promised']).optional(),
  promiseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
