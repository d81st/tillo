import { defineModule } from '../../../apps/hub/src/catalog/manifest.js';

/** Бронирование точек */
export const BOOKINGS_MODULE = defineModule({
  key: 'bookings',
  kind: 'tool',
  label: 'Бронирование',
  description: 'Бронь точек на время: расписание дня, «Клиент пришёл», неявки',
  icon: 'calendar',
  requires: ['stations'],
  permissions: [{ key: 'bookings.manage', roles: ['admin', 'operator'] }],
});
