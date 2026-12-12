import { solidPage } from '../../../solid/page';
import type { ScreenModule } from '../../../shared/screens';

/** Брони столов клуба */
export const bookingsScreen: ScreenModule = {
  module: 'bookings',
  pages: [{ path: '/bookings', load: solidPage(() => import('./bookings.page.solid')), module: 'bookings', title: 'Брони' }],
  nav: [{ to: '/bookings', label: 'Брони', icon: 'calendar', module: 'bookings', group: 'work', order: 41 }],
  settingsCards: [{ tab: 'business', visible: (c) => c.hasModule('stations') && c.hasModule('bookings'), load: () => import('./components/BookingsSettingsCard.solid') }],
  report: { parts: [{ slot: 'side', order: 10, when: (r) => !!r.bookings, load: () => import('./components/BookingsReportCard.solid') }] },
  customer: { sections: [{ order: 10, module: 'bookings', load: () => import('./components/CustomerBookings.solid') }] },
  audit: {
    actions: {
      'booking.create': 'Новая бронь',
      'booking.update': 'Бронь изменена',
      'booking.cancel': 'Бронь отменена',
      'booking.arrive': 'Клиент пришёл по брони',
      'booking.no_show': 'Клиент не пришёл по брони',
    },
    kinds: {
      booking: { icon: 'calendar', label: 'Бронь', tone: 'card' },
    },
    filters: [{ value: 'booking', label: 'Брони', order: 80 }],
  },
  staff: {
    perms: [
      { perm: 'bookings.manage', label: 'Брони', desc: 'Записывать, переносить и отменять брони, отмечать «пришёл» и «не пришёл»', on: 'Звонит клиент: «на 20:00 PS 5» — кассир сам ставит бронь, потом отмечает, что пришёл.', off: 'Брони только видит в расписании — записывает другой сотрудник.', group: 'Смены', groupOrder: 10, order: 70 },
    ],
  },
};
