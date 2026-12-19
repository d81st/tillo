import { countByCustomer, type TrustSource } from '../../../core/trust/index.js';

/** Предоплата: купленные абонементы — деньги вперёд, риска неоплаты нет */
export const membershipsTrust: TrustSource = {
  module: 'stations',
  rules: [{ key: 'membership', label: 'Купил абонемент (предоплата)', unit: 'абонемент', weight: 10 }],
  count: (db, ids) =>
    countByCustomer(db, `SELECT customer_id, COUNT(*)::int AS membership FROM customer_memberships WHERE customer_id = ANY($1::int[]) AND status <> 'cancelled' GROUP BY customer_id`, ids),
};
