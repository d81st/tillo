import { z } from 'zod';

/** Значки, из которых владелец выбирает вид точки; категорий у точек нет */
export const STATION_ICONS = ['station', 'gamepad', 'billiard', 'vr'] as const;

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
  })
  .refine((s) => !s.groupEnabled || (s.groupRate !== null && s.groupRate > 0), {
    message: 'Для группового тарифа укажите цену при 3+ человек',
    path: ['groupRate'],
  });

export type StationInput = z.infer<typeof stationSchema>;
