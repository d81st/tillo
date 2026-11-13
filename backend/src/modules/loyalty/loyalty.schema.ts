import { z } from 'zod';

export const loyaltySettingsSchema = z.object({
  on: z.boolean(),
  earnPct: z.number().min(0, 'Процент — от 0').max(30, 'Процент — до 30'),
  maxRedeemPct: z.number().int().min(0, 'Доля — от 0%').max(100, 'Доля — до 100%'),
});

export const adjustSchema = z.object({
  delta: z.number().int().refine((v) => v !== 0, 'Укажите, сколько начислить или списать').refine((v) => Math.abs(v) <= 100_000_000, 'Слишком большая сумма'),
  reason: z.string().trim().min(2, 'Укажите причину').max(200),
});
