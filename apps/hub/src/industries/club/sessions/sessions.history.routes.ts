import type { NativeRouter } from '../../../http/native.js';
import { MONEY_PERMS } from '../../../middleware/auth.js';
import { sessionHistory } from './sessions.history.service.js';

export function historyRoutes(r: NativeRouter) {
  // История сессий: пагинация, поиск, фильтры
  r.get('/', { perms: [...MONEY_PERMS] }, async (req) => sessionHistory(req.query as Record<string, unknown>, req.user!));
}
