import { type ReportPart } from '@hub/kit';

/** Турниры клуба: взносы — выручка по оплатам (возвраты взносов вычитаются) */
export const tournamentsReport: ReportPart = {
  module: 'tournaments',
  payments: [{ source: 'tournament', channel: 'tournaments' }],
  async numbers(_db, _f, { paid }) {
    const tournamentRevenue = paid('tournament');
    return { fields: { tournamentRevenue }, revenue: tournamentRevenue, discounts: 0, cogs: 0, checks: 0 };
  },
  earned: { source: 'tournament' },
  paymentRows: {
    joins: `LEFT JOIN tournaments ptr ON p.ref_type = 'tournament' AND ptr.id = p.ref_id`,
    select: `ptr.name AS tournament_name`,
    title: (r) => (r.source !== 'tournament' ? null : `${r.kind === 'refund' ? 'Возврат взноса' : 'Взнос'} · турнир «${r.tournament_name ?? ''}»`),
  },
};
