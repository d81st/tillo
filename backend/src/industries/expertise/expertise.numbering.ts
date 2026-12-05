import type { NumberSeries } from '../../core/numbering/index.js';

/**
 * Номера дел. Умолчание — как в заключениях AvtoExpert Pro: «день-порядок/месяц/07», счёт заново каждый день
 * (например, 05-2/08/07 — второе заключение 5 августа; 07 — постоянный код организации). Бизнес меняет шаблон в настройках.
 */
export const expertiseNumbers: NumberSeries = {
  key: 'expertise_case',
  label: 'Номера дел автоэкспертизы',
  module: 'expertise',
  perms: ['expertise.manage'],
  defaultPattern: '{DD}-{N}/{MM}/07',
  defaultReset: 'day',
  async taken(db, from, to) {
    const { rows } = await db.query<{ number: string }>("SELECT number FROM expertise_cases WHERE number <> '' AND received_on BETWEEN $1 AND $2", [from, to]);
    return rows.map((r) => r.number);
  },
};
