/**
 * Единицы, за которые платят сверх цены модуля (для ПК-зала — компьютеры). Ядро отраслей не знает: модуль сам говорит,
 * что считать, и подключается в src/modules.ts. Считается по бизнесу в системном режиме — так же администратор системы
 * видит цену чужого бизнеса, не заходя в него.
 */
export interface BillingUnit {
  module: string;
  /** Как называется единица: «компьютер» */
  label: string;
  count(businessId: number): Promise<number>;
}

const units = new Map<string, BillingUnit>();

export function registerBillingUnit(u: BillingUnit): void {
  units.set(u.module, u);
}

export const billingUnitOf = (module: string): BillingUnit | undefined => units.get(module);
export const billingUnits = (): BillingUnit[] => [...units.values()];
