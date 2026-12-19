import { withDefaults, type NativeRoutes } from '../../../http/native.js';
import { closeRoutes } from './sessions.close.routes.js';
import { historyRoutes } from './sessions.history.routes.js';
import { liveRoutes } from './sessions.live.routes.js';
import { startRoutes } from './sessions.start.routes.js';

/** Сессии точек: старт, живая сессия, оплата и история. Пути /api/sessions те же. Родные маршруты Fastify. */
export const sessionsRoutes: NativeRoutes = (root) => {
  const r = withDefaults(root, { module: 'stations' });
  startRoutes(r);
  liveRoutes(r);
  closeRoutes(r);
  historyRoutes(r);
};
