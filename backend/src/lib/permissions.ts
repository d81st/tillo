/** Матрица прав: роль задаёт пресет, поправки поверх роли точечно включают/выключают права. */
export const PERMISSIONS = [
  'session.start',
  'session.close',
  'session.void',
  'bar.sell',
  'bar.manage',
  'stations.manage',
  'shift.open',
  'shift.close',
  'shift.confirm',
  'reports.view',
  'expenses.manage',
  'debts.manage',
  'debts.approve',
  'bookings.manage',
  'discount.apply',
  'staff.manage',
  'settings.manage',
  'audit.view',
  // Салон: вся запись и очередь салона; только свои визиты (мастер); принимать оплату визита; услуги и мастера
  'visits.manage',
  'visits.own',
  'visits.pay',
  'services.manage',
  // Кафе: принимать заказы (официант), принимать оплату заказа, экран кухни (повар), столы зала
  'orders.manage',
  'orders.pay',
  'kitchen.view',
  'tables.manage',
  // Возврат товара покупателем: деньги из кассы — отдельное право (у кассира по умолчанию нет)
  'sales.refund',
] as const;

export type Permission = (typeof PERMISSIONS)[number];
export type Role = 'superadmin' | 'owner' | 'admin' | 'operator' | 'master' | 'waiter' | 'cook';

/** Работа кассира, которую владелец не делает (принцип «четырёх глаз»: делает один, проверяет другой) */
export const OWNER_EXCLUDED: readonly Permission[] = ['session.start', 'shift.open', 'shift.close', 'bar.sell', 'debts.manage', 'bookings.manage', 'visits.pay', 'visits.own', 'orders.manage', 'orders.pay', 'kitchen.view', 'sales.refund'];

export const ROLE_PRESETS: Record<Role, readonly Permission[]> = {
  // Суперадмин регистрирует клубы и не работает с их данными
  superadmin: [],
  // Владелец не делает работу кассира: не запускает время (только аварийная остановка),
  // не открывает и не сдаёт смену, не продаёт бар, не записывает долги и не принимает их оплату.
  // Он смотрит, кто что сделал, принимает сданные смены и утверждает погашения.
  owner: PERMISSIONS.filter((p) => !OWNER_EXCLUDED.includes(p)),
  // Утверждать погашения по умолчанию может только владелец (администратору можно выдать отдельно)
  admin: PERMISSIONS.filter((p) => p !== 'debts.approve'),
  operator: ['session.start', 'session.close', 'bar.sell', 'shift.open', 'shift.close', 'bookings.manage', 'visits.manage', 'visits.pay', 'orders.manage', 'orders.pay'],
  // Мастер со своего телефона: свои записи, «начал / закончил», свой заработок. Деньги — если владелец разрешит (visits.pay)
  master: ['visits.own'],
  // Официант: столы и заказы со своего телефона; принимать оплату — если владелец разрешит (orders.pay)
  waiter: ['orders.manage'],
  // Повар: экран кухни — что готовить и что готово
  cook: ['kitchen.view'],
};

export function isPermission(p: string): p is Permission {
  return (PERMISSIONS as readonly string[]).includes(p);
}

/**
 * Итоговые права: пресет роли + поправки. У владельца права зафиксированы и поправками не меняются;
 * ownerWorks — владелец сам работает за кассой (настройка бизнеса): получает и работу кассира.
 */
export function effectivePermissions(role: Role, overrides: Record<string, boolean> | null | undefined, opts: { ownerWorks?: boolean } = {}): Permission[] {
  if (role === 'owner' && opts.ownerWorks) return [...PERMISSIONS];
  if (role === 'owner' || role === 'superadmin') return [...ROLE_PRESETS[role]];
  const set = new Set<Permission>(ROLE_PRESETS[role] ?? []);
  for (const [k, v] of Object.entries(overrides ?? {})) {
    if (!isPermission(k)) continue;
    if (v) set.add(k);
    else set.delete(k);
  }
  return PERMISSIONS.filter((p) => set.has(p));
}

/** Оставить в поправках только то, что реально отличается от пресета роли */
export function normalizeOverrides(role: Role, wanted: Permission[]): Record<string, boolean> {
  const preset = new Set(ROLE_PRESETS[role]);
  const want = new Set(wanted);
  const out: Record<string, boolean> = {};
  for (const p of PERMISSIONS) {
    if (preset.has(p) && !want.has(p)) out[p] = false;
    if (!preset.has(p) && want.has(p)) out[p] = true;
  }
  return out;
}
