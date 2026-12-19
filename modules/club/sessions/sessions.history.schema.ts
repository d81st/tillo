import { z } from 'zod';

const id = z.number().int().positive();

/** Фильтры истории сессий. Период — для тех, у кого есть отчёты; остальным сервер показывает сегодня и свои смены */
export const historySchema = z.object({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  stationId: id.optional(),
  shiftId: id.optional(),
  /** Поиск: точка, кассир, клиент или номер сессии (#123) */
  q: z.string().max(100).optional(),
  method: z.enum(['cash', 'card', 'online', 'transfer', 'debt', 'mixed', 'membership']).optional(),
  status: z.enum(['closed', 'cancelled']).optional(),
  /** «Показать ещё» растит число строк; больше 200 сервер не отдаёт (не ошибка — просто 200) */
  limit: z.number().int().min(1).optional(),
  offset: z.number().int().min(0).optional(),
});

export type HistoryQuery = z.infer<typeof historySchema>;
