import { z } from 'zod';

export const trustConfigSchema = z
  .object({
    on: z.boolean(),
    debtMin: z.number().int('Порог — целое число').min(0, 'Порог — от 0').max(1_000_000, 'Слишком большой порог'),
    levels: z
      .array(z.object({ name: z.string().trim().min(1, 'Назовите уровень').max(30), min: z.number().int().min(0).max(1_000_000) }))
      .min(2, 'Нужно хотя бы два уровня')
      .max(8, 'Уровней — не больше восьми'),
    presets: z.array(z.object({ label: z.string().trim().min(2).max(40), points: z.number().int().min(-1000).max(1000).refine((v) => v !== 0, 'Баллы не могут быть нулём') })).max(12),
    weights: z.record(z.string().max(40), z.number().int().min(-1000, 'Вес — от −1000').max(1000, 'Вес — до 1000')),
    longSessionMin: z.number().int().min(30, 'Длинная сессия — от 30 минут').max(1440),
    offpeakFrom: z.number().int().min(0).max(23),
    offpeakTo: z.number().int().min(1).max(24),
  })
  .refine((v) => v.levels.some((l) => l.min === 0), { message: 'Первый уровень начинается с 0 баллов', path: ['levels'] })
  .refine((v) => new Set(v.levels.map((l) => l.min)).size === v.levels.length, { message: 'У двух уровней одинаковый порог', path: ['levels'] })
  .refine((v) => v.offpeakFrom !== v.offpeakTo, { message: 'Укажите непиковые часы', path: ['offpeakTo'] });

export const trustAdjustSchema = z.object({
  delta: z.number().int('Баллы — целое число').refine((v) => v !== 0, 'Укажите, сколько начислить или списать').refine((v) => Math.abs(v) <= 100_000, 'Слишком много баллов'),
  reason: z.string().trim().min(2, 'Укажите причину').max(200),
});
