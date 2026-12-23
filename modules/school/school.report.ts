import { type ReportPart } from '@hub/kit';

/** Учебный центр: оплата обучения — выручка по оплатам в кассу; возврат переплаты — в той же строке, минусом */
export const schoolReport: ReportPart = {
  module: 'school',
  payments: [{ source: 'tuition', channel: 'tuition', refundsInside: true }],
  async numbers(_db, _f, { paid }) {
    // Месяц оплачивают вперёд, начисление — не деньги
    const tuitionRevenue = paid('tuition');
    return { fields: { tuitionRevenue }, revenue: tuitionRevenue, discounts: 0, cogs: 0, checks: 0 };
  },
  earned: { source: 'tuition' },
  paymentRows: {
    joins: `LEFT JOIN school_enrollments pse2 ON p.ref_type = 'school_enrollment' AND pse2.id = p.ref_id
            LEFT JOIN customers psch ON psch.id = pse2.customer_id
            LEFT JOIN school_groups psg ON psg.id = pse2.group_id`,
    select: `psch.name AS student_name, psg.name AS school_group`,
    title: (r) =>
      r.source !== 'tuition' ? null : `${r.kind === 'refund' ? 'Возврат за обучение' : 'Обучение'} · ${r.student_name ?? ''} · ${r.school_group ?? ''}`,
  },
};
