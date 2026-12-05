import type { ReportPart } from '../../core/reports/index.js';

/** __LABEL__: выручка — оплаты в кассу (source «__KEY__»); долг и неоплаченное — не деньги, они в «Долгах» и в списке записей */
export const __KEY__Report: ReportPart = {
  module: '__KEY__',
  payments: [{ source: '__KEY__', channel: '__KEY__' }],
  async numbers(_db, _f, { paid }) {
    const revenue = paid('__KEY__');
    return { fields: { __KEY__Revenue: revenue }, revenue, discounts: 0, cogs: 0, checks: 0 };
  },
  paymentRows: {
    joins: `LEFT JOIN __KEY___items p__KEY__i ON p.ref_type = '__KEY___item' AND p__KEY__i.id = p.ref_id`,
    select: `p__KEY__i.title AS __KEY___title`,
    title: (r) => (r.source !== '__KEY__' ? null : `__LABEL__ · ${r.__KEY___title ?? ''}`),
  },
};
