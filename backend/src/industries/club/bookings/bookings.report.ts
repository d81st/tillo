import type { ReportPart } from '../../../core/reports/index.js';
import { bookingStats, upcomingBookings } from './bookings.service.js';

/** Брони клуба: ближайшие и опаздывающие — в шапке, итоги броней за период — рядом с отчётом */
export const bookingsReport: ReportPart = {
  module: 'bookings',
  summary: {
    modules: ['stations', 'bookings'],
    empty: { bookings: null },
    load: async (db) => {
      // Это время, не деньги — считаем каждый опрос
      const upcoming = await upcomingBookings(db);
      return { bookings: { upcoming, late: upcoming.filter((b) => b.late).length } };
    },
  },
  period: {
    modules: ['stations', 'bookings'],
    empty: { bookings: null },
    load: async (db, f) => ({ bookings: await bookingStats(db, f.from, f.to) }),
  },
};
