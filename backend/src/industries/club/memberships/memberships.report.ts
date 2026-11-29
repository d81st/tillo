import type { ReportPart } from '../../../core/reports/index.js';

/** Абонементы клуба: оплата — предоплата (в выручку идут сыгранные минуты, через сессии) */
export const membershipsReport: ReportPart = {
  module: 'memberships',
  payments: [{ source: 'membership', channel: 'prepaid' }],
  paymentRows: {
    joins: `LEFT JOIN customer_memberships pcm ON p.ref_type = 'membership' AND pcm.id = p.ref_id LEFT JOIN customers pcmc ON pcmc.id = pcm.customer_id`,
    select: `pcm.id AS club_membership_id`,
    customer: 'pcmc.name',
    title: (r) => (r.club_membership_id == null ? null : `${r.kind === 'refund' ? 'Возврат за абонемент' : 'Абонемент'} · ${r.customer_name ?? ''}`),
  },
};
