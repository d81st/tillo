import type { LoyaltyChoice } from './loyalty.types';

/** Тело для сервера: без клиента — ничего; без списания — только клиент (начисление) */
export function loyaltyBody(c: LoyaltyChoice | null): { customerId: number; redeem: number } | undefined {
  if (!c?.customerId) return undefined;
  return { customerId: c.customerId, redeem: Math.max(0, Math.floor(c.redeem)) };
}

/** Сколько баллов начислят за оплату деньгами (как на сервере: процент вниз до целого) */
export function pointsFor(paid: number, earnPct: number): number {
  return paid > 0 && earnPct > 0 ? Math.floor((paid * earnPct) / 100) : 0;
}
