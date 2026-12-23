import { type ReportPart } from '@hub/kit';

/** Автоэкспертиза: выручка — оплаты заключений в кассу (source «expertise»); долг и неоплаченное — не деньги, они в «Долгах» и в списке дел */
export const expertiseReport: ReportPart = {
  module: 'expertise',
  payments: [{ source: 'expertise', channel: 'expertise' }],
  async numbers(_db, _f, { paid }) {
    const revenue = paid('expertise');
    return { fields: { expertiseRevenue: revenue }, revenue, discounts: 0, cogs: 0, checks: 0 };
  },
  earned: { source: 'expertise' },
  paymentRows: {
    joins: `LEFT JOIN expertise_cases pexc ON p.ref_type = 'expertise_case' AND pexc.id = p.ref_id`,
    select: `pexc.car_model AS expertise_car, pexc.plate AS expertise_plate`,
    title: (r) => (r.source !== 'expertise' ? null : `Автоэкспертиза · ${r.expertise_car ?? ''} ${r.expertise_plate ?? ''}`.trim()),
  },
};
