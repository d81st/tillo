import type { NativeRouter } from '../../http/native.js';
import { parseId } from '../../middleware/errors.js';
import { can, MONEY_PERMS } from '../../middleware/auth.js';
import { deleteSale, listSales } from './sales.list.service.js';

export function listRoutes(r: NativeRouter) {
  /** Список продаж: без права на отчёты — только за сегодня */
  r.get('/', { perms: [...MONEY_PERMS] }, async (req) => {
    const q = req.query as Record<string, unknown>;
    return listSales({
      all: can(req.user, 'reports.view'),
      from: typeof q.from === 'string' ? q.from : null,
      to: typeof q.to === 'string' ? q.to : null,
      shiftId: q.shiftId ? Number(q.shiftId) : null,
      limit: Math.min(Math.max(Number(q.limit ?? 100) || 100, 1), 300),
    });
  });

  /** Удаление продажи: работник — только свою и в первые 5 минут, с правом session.void — любую в открытой смене */
  r.delete('/:id(^\\d+$)', { perms: ['bar.sell', 'session.void'] }, async (req) => {
    const id = parseId((req.params as Record<string, string>).id);
    const body = req.body as { reason?: unknown } | undefined;
    const reason = typeof body?.reason === 'string' ? body.reason.slice(0, 200) : '';
    return deleteSale(id, req.user!, reason);
  });
}
