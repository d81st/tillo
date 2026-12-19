import { z } from 'zod';

/** Проверка входа серверных функций журнала (zod) — только сервер */
export const listAuditSchema = z.object({
  limit: z.number().int().min(1).max(200).optional().default(50),
  offset: z.number().int().min(0).optional().default(0),
  /** Раздел записей (shift, expense, …) */
  entity: z.string().trim().max(40).optional(),
  userId: z.number().int().positive().optional(),
  /** Поиск по действию и заметке */
  q: z.string().trim().max(100).optional(),
});
export type AuditFilter = z.output<typeof listAuditSchema>;
