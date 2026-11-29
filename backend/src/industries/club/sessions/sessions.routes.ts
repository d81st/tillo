import { Router } from 'express';
import { requireModule } from '../../../core/lib/modules.js';
import { authRequired } from '../../../middleware/auth.js';
import { closeRouter } from './sessions.close.routes.js';
import { historyRouter } from './sessions.history.routes.js';
import { liveRouter } from './sessions.live.routes.js';
import { startRouter } from './sessions.start.routes.js';


/** Сессии точек: старт, живая сессия, оплата и история. Пути /api/sessions те же. */
export const sessionsRouter = Router();
sessionsRouter.use(authRequired, requireModule('stations'));
sessionsRouter.use(startRouter);
sessionsRouter.use(liveRouter);
sessionsRouter.use(closeRouter);
sessionsRouter.use(historyRouter);
