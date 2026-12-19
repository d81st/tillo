import { countByCustomer, type TrustSource } from '../../../core/trust/index.js';

/** Участие в турнирах клуба */
export const tournamentsTrust: TrustSource = {
  module: 'stations',
  rules: [{ key: 'tournament', label: 'Участие в турнире', unit: 'турнир', weight: 10 }],
  count: (db, ids) =>
    countByCustomer(db, `SELECT customer_id, COUNT(*)::int AS tournament FROM tournament_teams WHERE customer_id = ANY($1::int[]) AND status = 'active' GROUP BY customer_id`, ids),
};
