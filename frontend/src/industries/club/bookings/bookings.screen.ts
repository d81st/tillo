import type { ScreenModule } from '../../../shared/screens';

/** Брони столов клуба */
export const bookingsScreen: ScreenModule = {
  module: 'bookings',
  pages: [{ path: '/bookings', load: () => import('./bookings.page'), module: 'bookings', title: 'Брони' }],
  nav: [{ to: '/bookings', label: 'Брони', icon: 'calendar', module: 'bookings', group: 'work', order: 41 }],
};
