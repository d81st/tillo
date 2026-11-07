import { Router } from 'express';
import { requireModule } from '../../lib/modules.js';
import { authRequired } from '../../middleware/auth.js';
import { closeRouter } from './close.routes.js';
import { historyRouter } from './history.routes.js';
import { liveRouter } from './live.routes.js';
import { startRouter } from './start.routes.js';

export { loadActiveSessionView } from './context.js';

/** Сессии точек: старт, живая сессия, оплата и история. Пути /api/sessions те же. */
export const sessionsRouter = Router();
sessionsRouter.use(authRequired, requireModule('stations'));
sessionsRouter.use(startRouter);
sessionsRouter.use(liveRouter);
sessionsRouter.use(closeRouter);
sessionsRouter.use(historyRouter);
