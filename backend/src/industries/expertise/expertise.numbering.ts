import type { NumberSeries } from '../../core/numbering/index.js';

/**
 * Номера дел. Умолчание — как в заключениях AvtoExpert: «день-порядок/месяц/год», счёт заново каждый день
 * (например, 30-4/09/26 — четвёртое дело 30 сентября 2026). Бизнес меняет шаблон в настройках.
 */
export const expertiseNumbers: NumberSeries = {
  key: 'expertise_case',
  label: 'Номера дел автоэкспертизы',
  module: 'expertise',
  perms: ['expertise.manage'],
  defaultPattern: '{DD}-{N}/{MM}/{YY}',
  defaultReset: 'day',
  async taken(db, from, to) {
    const { rows } = await db.query<{ number: string }>("SELECT number FROM expertise_cases WHERE number <> '' AND received_on BETWEEN $1 AND $2", [from, to]);
    return rows.map((r) => r.number);
  },
};
