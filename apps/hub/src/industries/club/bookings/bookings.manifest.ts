import { defineModule } from '../../../catalog/manifest.js';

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
