import { z } from 'zod';

export const appNameSchema = z.object({ name: z.string().trim().min(1, 'Укажите название').max(40, 'Название — до 40 символов') });

/** Приложение вводит код из CRM */
export const pairSchema = z.object({
  code: z.string().regex(/^\d{6}$/),
  version: z.string().trim().max(40).optional().default(''),
  machine: z.string().trim().max(100).optional().default(''),
});

const extId = z.string().trim().min(1).max(64);

/** Список компьютеров зала: приложение присылает его целиком — кого нет в списке, тот снят */
export const pcsSchema = z.object({
  pcs: z
    .array(
      z.object({
        extId,
        name: z.string().trim().min(1).max(40),
        zone: z.string().trim().max(30).optional().default(''),
        specs: z.string().trim().max(120).optional().default(''),
      }),
    )
    .max(300, 'За раз — до 300 компьютеров'),
});

export const PC_STATUSES = ['free', 'busy', 'offline', 'service'] as const;

export const heartbeatSchema = z.object({
  version: z.string().trim().max(40).optional(),
  pcs: z.array(z.object({ extId, status: z.enum(PC_STATUSES) })).max(300).optional().default([]),
});

/**
 * Завершённая сессия из приложения. Проверка сумм — по каждой сессии отдельно:
 * одна кривая запись не должна навсегда застрять в очереди приложения вместе с хорошими.
 */
export const pcSessionSchema = z.object({
  extId,
  pcExtId: z.string().trim().max(64).optional(),
  pcName: z.string().trim().max(40).optional().default(''),
  startedAt: z.string().datetime({ offset: true }),
  endedAt: z.string().datetime({ offset: true }),
  minutes: z.number().int().min(0).max(7 * 24 * 60),
  amount: z.number().int().min(0).max(100_000_000),
  discount: z.number().int().min(0).max(100_000_000).optional().default(0),
  cash: z.number().int().min(0).optional().default(0),
  card: z.number().int().min(0).optional().default(0),
  other: z.number().int().min(0).optional().default(0),
  customerPhone: z.string().trim().max(30).optional(),
  customerName: z.string().trim().max(80).optional().default(''),
  operator: z.string().trim().max(60).optional().default(''),
  tariff: z.string().trim().max(60).optional().default(''),
  note: z.string().trim().max(200).optional().default(''),
});
export type PcSessionInput = z.infer<typeof pcSessionSchema>;

/** Пачка сессий: сам массив проверяется мягко, каждая сессия — отдельно */
export const sessionsBatchSchema = z.object({ sessions: z.array(z.unknown()).min(1).max(200, 'За раз — до 200 сессий') });

export const sessionsListSchema = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
});
