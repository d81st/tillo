import type { ReportPart } from '../../core/reports/index.js';

/** Кафе: чаевые официантам — в кассе, но не выручка (выдаются из кассы изъятием) */
export const cafeReport: ReportPart = {
  module: 'cafe',
  payments: [{ source: 'tip', channel: 'tips' }],
  paymentRows: {
    joins: '',
    select: '',
    title: (r) => (r.source === 'tip' ? `Чаевые, чек #${r.sale_id}` : null),
  },
};
