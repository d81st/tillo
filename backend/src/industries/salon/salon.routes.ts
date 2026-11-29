import { Router } from 'express';
import { requireModule } from '../../core/lib/modules.js';
import { authRequired } from '../../middleware/auth.js';
import { earningsRouter } from './salon.earnings.routes.js';
import { scheduleRouter } from './salon.schedule.routes.js';
import { servicesRouter } from './salon.services.routes.js';
import { settingsRouter } from './salon.settings.routes.js';
import { giftsRouter } from './salon.gifts.routes.js';
import { historyRouter } from './salon.history.routes.js';
import { passesRouter } from './salon.passes.routes.js';
import { visitsRouter } from './salon.visits.routes.js';

export { bookOnline, cancelOnline } from './salon.online.js';

/**
 * Салон / парикмахерская: услуги, мастера, визиты.
 * Визит — запись к мастеру на время (booked) или клиент в живой очереди (waiting) →
 * у мастера (in_service) → мастер закончил (finished) → оплачен (done). Отмена и «не пришёл» — с причиной.
 * Оплата идёт через общую кассу смены, мастеру начисляется процент от услуг.
 * HTTP разложен по фичам; пути /api/salon те же.
 */
export const salonRouter = Router();
salonRouter.use(authRequired, requireModule('salon'));
salonRouter.use(servicesRouter);
salonRouter.use(scheduleRouter);
salonRouter.use(passesRouter);
salonRouter.use(giftsRouter);
salonRouter.use(historyRouter);
salonRouter.use(visitsRouter);
salonRouter.use(earningsRouter);
salonRouter.use(settingsRouter);
