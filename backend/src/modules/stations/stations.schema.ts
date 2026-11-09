import { z } from 'zod';

/** Значки, из которых владелец выбирает вид точки; категорий у точек нет */
export const STATION_ICONS = ['station', 'gamepad', 'billiard', 'vr', 'pc'] as const;

export const stationSchema = z
  .object({
    name: z.string().trim().min(1, 'Укажите название').max(40, 'Название — до 40 символов'),
    zone: z.string().trim().max(30, 'Зона — до 30 символов').optional().default(''),
    hourlyRate: z.number().int().min(0, 'Тариф не может быть отрицательным'),
    groupEnabled: z.boolean().optional().default(false),
    groupRate: z.number().int().min(0).nullable().optional().default(null),
    isActive: z.boolean().optional().default(true),
    sortOrder: z.number().int().optional().default(0),
    icon: z.enum(STATION_ICONS).optional().default('station'),
    /** Характеристики: «RTX 4070 · i7-13700 · 240 Гц» */
    specs: z.string().trim().max(120, 'Характеристики — до 120 символов').optional().default(''),
  })
  .refine((s) => !s.groupEnabled || (s.groupRate !== null && s.groupRate > 0), {
    message: 'Для группового тарифа укажите цену при 3+ человек',
    path: ['groupRate'],
  });

export type StationInput = z.infer<typeof stationSchema>;

/** Сразу несколько одинаковых точек: «ПК 1»…«ПК 20» в зоне VIP */
export const bulkStationsSchema = z.object({
  prefix: z.string().trim().min(1, 'Укажите название').max(30, 'Название — до 30 символов'),
  from: z.number().int().min(1, 'Номер — от 1').max(999),
  count: z.number().int().min(1, 'Хотя бы одна точка').max(50, 'За раз — не больше 50 точек'),
  zone: z.string().trim().max(30, 'Зона — до 30 символов').optional().default(''),
  hourlyRate: z.number().int().min(0, 'Тариф не может быть отрицательным'),
  icon: z.enum(STATION_ICONS).optional().default('pc'),
  specs: z.string().trim().max(120, 'Характеристики — до 120 символов').optional().default(''),
});
export type BulkStationsInput = z.infer<typeof bulkStationsSchema>;
