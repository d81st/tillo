import { num, periodCond, periodParams, type ReportFilter, type ReportPart } from '@hub/kit';

/** Оплаченные визиты периода или смены (v) */
const done = (f: ReportFilter) => periodCond(f, { done: `v.status = 'done'`, shift: 'v.shift_id', at: 'v.finished_at' });

/** Салон: визиты — выручка услуг (товары визита — в баре), скидки, материалы в себестоимость; абонементы и сертификаты */
export const salonReport: ReportPart = {
  module: 'salon',
  payments: [
    { source: 'visit', channel: 'services' },
    { source: 'membership', channel: 'prepaid' },
  ],
  // Визит, оплаченный абонементом, не создаёт платёж, а выручка услуг уже в отчёте
  stamps: [`(SELECT COALESCE(MAX(EXTRACT(EPOCH FROM updated_at))::bigint, 0) FROM visits WHERE status = 'done')`],

  async numbers(db, f) {
    const { rows } = await db.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(v.services_amount), 0)::bigint AS services,
              COALESCE(SUM(v.discount_amount), 0)::bigint AS disc,
              COALESCE(SUM(v.materials_cost), 0)::bigint AS materials
       FROM visits v WHERE ${done(f)}`,
      periodParams(f),
    );
    const v = rows[0];
    const servicesRevenue = num(v.services);
    return {
      fields: { visitsCount: v.n, servicesRevenue },
      revenue: servicesRevenue,
      discounts: num(v.disc),
      cogs: num(v.materials),
      checks: v.n,
    };
  },

  earned: { from: (f) => `visits v WHERE ${done(f)}`, at: 'v.finished_at', amount: 'v.services_amount', discount: 'v.discount_amount', by: 'v.closed_by' },

  // Новые записи клиентов через Telegram, отмены клиентом, оплаченные визиты
  activity({ on, can, who, since, tz }) {
    if (!on('salon') || !(can('visits.manage') || can('reports.view'))) return [];
    const master = `COALESCE(NULLIF(m.full_name, ''), m.username)`;
    const client = `COALESCE(c.name, NULLIF(v.customer_name, ''))`;
    return [
      `SELECT 'visit_online', v.created_at, to_char(v.starts_at AT TIME ZONE '${tz}', 'DD.MM HH24:MI') || ' · ' || ${master},
              ${client}, NULL, NULL, NULL, 'Telegram'
       FROM visits v LEFT JOIN users m ON m.id = v.master_id LEFT JOIN customers c ON c.id = v.customer_id
       WHERE v.source = 'telegram' AND v.created_at > ${since}`,
      `SELECT 'visit_cancel', v.updated_at, to_char(v.starts_at AT TIME ZONE '${tz}', 'DD.MM HH24:MI') || ' · ' || ${master},
              ${client}, NULL, NULL, NULL, 'клиент в Telegram'
       FROM visits v LEFT JOIN users m ON m.id = v.master_id LEFT JOIN customers c ON c.id = v.customer_id
       WHERE v.status = 'cancelled' AND v.cancel_reason = 'Клиент отменил в Telegram' AND v.updated_at > ${since}`,
      `SELECT 'visit_paid', v.updated_at, ${master}, ${client}, NULL, v.total_due, v.payment_method, ${who}
       FROM visits v LEFT JOIN users m ON m.id = v.master_id LEFT JOIN customers c ON c.id = v.customer_id
       LEFT JOIN users u ON u.id = v.closed_by
       WHERE v.status = 'done' AND v.updated_at > ${since}`,
    ];
  },

  paymentRows: {
    joins: `LEFT JOIN customer_salon_passes psp ON p.ref_type = 'salon_pass' AND psp.id = p.ref_id
            LEFT JOIN customers pspc ON pspc.id = psp.customer_id
            LEFT JOIN salon_gift_cards pg ON p.ref_type = 'salon_gift' AND pg.id = p.ref_id
            LEFT JOIN customers pgc ON pgc.id = pg.buyer_customer_id
            LEFT JOIN visits pv ON p.ref_type = 'visit' AND pv.id = p.ref_id
            LEFT JOIN customers pvc ON pvc.id = pv.customer_id`,
    select: `psp.id AS salon_pass_id, psp.name AS salon_pass_name, pg.code AS salon_gift_code, NULLIF(pv.customer_name, '') AS visit_customer`,
    customer: `pspc.name, pgc.name, NULLIF(pg.recipient_name, ''), pvc.name`,
    title(r) {
      if (r.source === 'visit') {
        const who = r.customer_name ?? r.visit_customer;
        return `${r.kind === 'refund' ? 'Возврат за визит' : 'Визит салона'}${who ? ` · ${who}` : ''}`;
      }
      if (r.source !== 'membership') return null;
      if (r.salon_gift_code) return `${r.kind === 'refund' ? 'Возврат сертификата' : 'Сертификат'} ${r.salon_gift_code} · ${r.customer_name ?? ''}`;
      if (r.salon_pass_id != null)
        return `${r.kind === 'refund' ? 'Возврат за абонемент' : 'Абонемент'}${r.salon_pass_name ? ` «${r.salon_pass_name}»` : ''} · ${r.customer_name ?? ''}`;
      return null;
    },
  },
};
