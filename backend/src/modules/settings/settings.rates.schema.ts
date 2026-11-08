import { z } from 'zod';

export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export const time = (msg: string) => z.string().regex(TIME_RE, msg);

// ---------- Тарифные планы (ночной, выходного дня) ----------
export const planSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название').max(60),
  zone: z.string().trim().max(30).nullable().optional().default(null).transform((v) => v || null),
  stationId: z.number().int().nullable().optional().default(null),
  startsAt: time('Начало в формате ЧЧ:ММ'),
  endsAt: time('Конец в формате ЧЧ:ММ'),
  daysMask: z.number().int().min(1, 'Выберите дни недели').max(127),
  hourlyRate: z.number().int().min(0, 'Тариф не может быть отрицательным'),
  priority: z.number().int().optional().default(0),
  isActive: z.boolean().optional().default(true),
});

// ---------- Пакеты («1 час», «3 часа», «ночь 22:00–08:00») ----------
export const packageSchema = z
  .object({
    name: z.string().trim().min(1, 'Укажите название').max(60),
    zone: z.string().trim().max(30).nullable().optional().default(null).transform((v) => v || null),
    kind: z.enum(['duration', 'until']),
    minutes: z.number().int().min(5).max(1440).nullable().optional().default(null),
    untilTime: time('Время в формате ЧЧ:ММ').nullable().optional().default(null),
    price: z.number().int().min(0, 'Цена не может быть отрицательной'),
    availableFrom: time('Время в формате ЧЧ:ММ').nullable().optional().default(null),
    availableTo: time('Время в формате ЧЧ:ММ').nullable().optional().default(null),
    isActive: z.boolean().optional().default(true),
    sortOrder: z.number().int().optional().default(0),
  })
  .refine((p) => (p.kind === 'duration' ? !!p.minutes : !!p.untilTime), {
    message: 'Укажите длительность или время окончания',
    path: ['minutes'],
  });

export type RatePlanInput = z.infer<typeof planSchema>;
export type PackageInput = z.infer<typeof packageSchema>;
