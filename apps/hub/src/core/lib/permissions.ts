import { PERMISSIONS, rolePermissions, type Permission } from '../../catalog/directions.js';
import type { StaffRole } from '../../catalog/manifest.js';

/**
 * Матрица прав: роль задаёт пресет, поправки поверх роли точечно включают/выключают права.
 * Сами права и роли по умолчанию объявляют ядро (catalog/core.manifest.ts) и модули (их *.manifest.ts) —
 * здесь только сборка: ядро не перечисляет права отраслей.
 */
export { PERMISSIONS, type Permission };
export type Role = 'superadmin' | StaffRole;

/**
 * Владелец наблюдает и управляет людьми — в работу смены не вмешивается: не запускает и не останавливает время,
 * не продаёт, не принимает деньги, не даёт скидок, не отменяет операции, не двигает товар и деньги кассы.
 * Ему — отчёты и аудит, сотрудники и их права, настройки, цены и справочники, приём смен и утверждение погашений.
 * Работает один — включает «Я сам работаю за кассой» (business_settings.owner_works): к этому добавляются права администратора.
 */
const OWNER_PERMISSIONS: readonly Permission[] = rolePermissions('owner');

export const ROLE_PRESETS: Record<Role, readonly Permission[]> = {
  // Суперадмин регистрирует клубы и не работает с их данными
  superadmin: [],
  owner: OWNER_PERMISSIONS,
  admin: rolePermissions('admin'),
  operator: rolePermissions('operator'),
  // Мастер со своего телефона: свои записи и заработок; в учебном центре та же роль — учитель
  master: rolePermissions('master'),
  // Официант: столы и заказы со своего телефона
  waiter: rolePermissions('waiter'),
  // Повар: экран кухни
  cook: rolePermissions('cook'),
};

function isPermission(p: string): p is Permission {
  return (PERMISSIONS as readonly string[]).includes(p);
}

/**
 * Итоговые права: пресет роли + поправки. У владельца права зафиксированы и поправками не меняются; ownerWorks — он сам за кассой.
 */
export function effectivePermissions(role: Role, overrides: Record<string, boolean> | null | undefined, ownerWorks = false): Permission[] {
  if (role === 'owner' && ownerWorks) return PERMISSIONS.filter((p) => ROLE_PRESETS.owner.includes(p) || ROLE_PRESETS.admin.includes(p));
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
