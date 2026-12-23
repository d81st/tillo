import { num, periodCond, periodParams, type ReportFilter, type ReportPart } from '@hub/kit';

/** Выехавшие за период или в смену (st) */
const left = (f: ReportFilter) => periodCond(f, { done: `st.status = 'checked_out'`, shift: 'st.shift_id', at: 'st.checked_out_at' });

/** Гостиница: выручка номеров — при выезде; оплата до выезда — предоплата, доплата при выезде — строка «Номера» */
export const hotelReport: ReportPart = {
  module: 'hotel',
  payments: [
    { source: 'stay', when: 'p.sale_id IS NULL', channel: 'prepaid', detailKey: 'stay_prepaid' },
    { source: 'stay', when: 'p.sale_id IS NOT NULL', channel: 'rooms' },
  ],
  // Товары в номер — уже в сумме проживания: в выручку бара не идут
  sales: { type: 'hotel_stay', included: true },
  stamps: [`(SELECT COALESCE(MAX(EXTRACT(EPOCH FROM checked_out_at))::bigint, 0) FROM hotel_stays)`],

  async numbers(db, f) {
    const { rows } = await db.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(st.total), 0)::bigint AS rooms
       FROM hotel_stays st WHERE ${left(f)}`,
      periodParams(f),
    );
    const roomsRevenue = num(rows[0].rooms);
    return { fields: { staysCount: rows[0].n, roomsRevenue }, revenue: roomsRevenue, discounts: 0, cogs: 0, checks: rows[0].n };
  },

  earned: { from: (f) => `hotel_stays st LEFT JOIN sales sl ON sl.id = st.sale_id WHERE ${left(f)}`, at: 'st.checked_out_at', amount: 'st.total', by: 'sl.created_by' },

  paymentRows: {
    joins: '',
    select: '',
    title: (r) =>
      r.source !== 'stay'
        ? null
        : r.kind === 'refund'
          ? 'Возврат, гостиница'
          : `${r.sale_id ? 'Выезд' : 'Предоплата'}, чек гостиницы${r.sale_id ? ` #${r.sale_id}` : ''}`,
  },
};
