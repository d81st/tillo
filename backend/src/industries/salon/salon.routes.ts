import { withDefaults, type NativeRoutes } from '../../http/native.js';
import { earningsRoutes } from './salon.earnings.routes.js';
import { scheduleRoutes } from './salon.schedule.routes.js';
import { servicesRoutes } from './salon.services.routes.js';
import { settingsRoutes } from './salon.settings.routes.js';
import { giftsRoutes } from './salon.gifts.routes.js';
import { historyRoutes } from './salon.history.routes.js';
import { passesRoutes } from './salon.passes.routes.js';
import { visitsRoutes } from './salon.visits.routes.js';

export { bookOnline, cancelOnline } from './salon.online.js';

/**
 * Салон / парикмахерская: услуги, мастера, визиты.
 * Визит — запись к мастеру на время (booked) или клиент в живой очереди (waiting) →
 * у мастера (in_service) → мастер закончил (finished) → оплачен (done). Отмена и «не пришёл» — с причиной.
 * Оплата идёт через общую кассу смены, мастеру начисляется процент от услуг.
 * HTTP разложен по фичам; пути /api/salon те же. Родные маршруты Fastify.
 */
export const salonRoutes: NativeRoutes = (root) => {
  const r = withDefaults(root, { module: 'salon' });
  servicesRoutes(r);
  scheduleRoutes(r);
  passesRoutes(r);
  giftsRoutes(r);
  historyRoutes(r);
  visitsRoutes(r);
  earningsRoutes(r);
  settingsRoutes(r);
};
