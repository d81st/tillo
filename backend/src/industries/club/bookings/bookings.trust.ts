import { countByCustomer, type TrustSource } from '../../../core/trust/index.js';

/** Брони: пришёл — плюс, не пришёл без предупреждения — штраф */
export const bookingsTrust: TrustSource = {
  module: 'bookings',
  rules: [
    { key: 'booking_arrived', label: 'Пришёл на бронь', unit: 'бронь', weight: 3 },
    { key: 'booking_no_show', label: 'Не пришёл на бронь', unit: 'бронь', weight: -15 },
  ],
  count: (db, ids) =>
    countByCustomer(
      db,
      `SELECT customer_id,
              COUNT(*) FILTER (WHERE status = 'arrived')::int AS booking_arrived,
              COUNT(*) FILTER (WHERE status = 'no_show')::int AS booking_no_show
       FROM bookings WHERE customer_id = ANY($1::int[]) GROUP BY customer_id`,
      ids,
    ),
};
