import { z } from 'zod';

export const tableSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название стола').max(40),
  zone: z.string().trim().max(40).optional().default(''),
  seats: z.number().int().min(1, 'Мест — от 1').max(100).optional().default(4),
  sortOrder: z.number().int().optional().default(0),
  isActive: z.boolean().optional().default(true),
});

/** Новый стол (без id) или изменение */
export const saveTableSchema = tableSchema.extend({ id: z.number().int().positive().optional() });

/** Столы: all — и выключенные (только тому, кто ведёт столы) */
export const listTablesSchema = z.object({ all: z.boolean().optional() });
