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
  // Интернет-магазин: собирать заказ из каталога и принимать оплату в общую кассу
  'shop.manage',
  'shop.pay',
  // Доставка: вести заказы магазина от «готов» до «вручили»
  'delivery.manage',
  // Гостиница: номера, заезд и выезд; оплата ночей в общую кассу
  'hotel.manage',
  'hotel.pay',
  // Зарплата: ставки сотрудников, премии и штрафы, авансы и выплаты (по умолчанию — только владелец)
  'payroll.manage',
  // Турниры клуба: создать турнир, записать участников, построить сетку, вносить результаты
  'tournaments.manage',
  // Учебный центр: курсы, группы, ученики и посещаемость; принимать оплату обучения; учитель — свои группы
  'school.manage',
  'school.pay',
  'school.own',
  // Вернуть переплату за обучение из кассы — по умолчанию только администратор
  'school.refund',
] as const;

export type Permission = (typeof PERMISSIONS)[number];
export type Role = 'superadmin' | 'owner' | 'admin' | 'operator' | 'master' | 'waiter' | 'cook';

/**
 * Владелец наблюдает и управляет людьми — в работу смены не вмешивается: не запускает и не останавливает время,
 * не продаёт, не принимает деньги, не даёт скидок, не отменяет операции, не двигает товар и деньги кассы.
 * Ему — отчёты и аудит, сотрудники и их права, настройки, цены и справочники, приём смен и утверждение погашений.
 * Всё рабочее делают администратор и кассиры.
 */
export const OWNER_PERMISSIONS: readonly Permission[] = [
  'reports.view',
  'audit.view',
  'staff.manage',
  'settings.manage',
  'shift.confirm',
  'debts.approve',
  'stations.manage',
  'bar.manage',
  'services.manage',
  'tables.manage',
  'payroll.manage',
  'tournaments.manage',
  // Небольшим учебным центром владелец часто управляет сам: курсы, группы, ученики. Деньги — по-прежнему касса
  'school.manage',
];

export const ROLE_PRESETS: Record<Role, readonly Permission[]> = {
  // Суперадмин регистрирует клубы и не работает с их данными
  superadmin: [],
  owner: OWNER_PERMISSIONS,
  // Утверждать погашения и вести зарплату по умолчанию может только владелец (администратору можно выдать отдельно)
  admin: PERMISSIONS.filter((p) => p !== 'debts.approve' && p !== 'payroll.manage'),
  operator: ['session.start', 'session.close', 'bar.sell', 'shift.open', 'shift.close', 'bookings.manage', 'visits.manage', 'visits.pay', 'orders.manage', 'orders.pay', 'shop.manage', 'shop.pay', 'delivery.manage', 'hotel.manage', 'hotel.pay', 'tournaments.manage', 'school.manage', 'school.pay'],
  // Мастер со своего телефона: свои записи, «начал / закончил», свой заработок. Деньги — если владелец разрешит (visits.pay)
  // В учебном центре та же роль — учитель: свои группы, отметка посещаемости (права открывает включённое направление)
  master: ['visits.own', 'school.own'],
  // Официант: столы и заказы со своего телефона; принимать оплату — если владелец разрешит (orders.pay)
  waiter: ['orders.manage'],
  // Повар: экран кухни — что готовить и что готово
  cook: ['kitchen.view'],
};

export function isPermission(p: string): p is Permission {
  return (PERMISSIONS as readonly string[]).includes(p);
}

/**
 * Итоговые права: пресет роли + поправки. У владельца права зафиксированы и поправками не меняются.
 */
export function effectivePermissions(role: Role, overrides: Record<string, boolean> | null | undefined): Permission[] {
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
