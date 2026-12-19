import { MONEY_PERMS, type NativeRouter } from '@hub/kit';
import { sessionHistory } from './sessions.history.service.js';

export function historyRoutes(r: NativeRouter) {
  // История сессий: пагинация, поиск, фильтры
  r.get('/', { perms: [...MONEY_PERMS] }, async (req) => sessionHistory(req.query as Record<string, unknown>, req.user!));
}
