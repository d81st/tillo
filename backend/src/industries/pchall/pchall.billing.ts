import { asSystem, query } from '../../db/pool.js';
import type { BillingUnit } from '../../core/billing/billing.units.js';

/** За что платят сверх цены модуля: за каждый компьютер зала (подписка по модулям, шаг 9) */
export const pchallBillingUnit: BillingUnit = {
  module: 'pchall',
  label: 'компьютер',
  async count(businessId) {
    const { rows } = await asSystem(() => query<{ n: number }>('SELECT COUNT(*)::int AS n FROM pc_hosts WHERE business_id = $1 AND is_active', [businessId]));
    return rows[0]?.n ?? 0;
  },
};
