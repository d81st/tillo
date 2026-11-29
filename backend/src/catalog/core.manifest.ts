import { definePermissions } from './manifest.js';

/**
 * Права ядра: смена, отчёты, скидки, сотрудники, настройки, журнал, зарплата.
 * Владелец наблюдает и управляет людьми — в работу смены не вмешивается (ему отчёты, люди, настройки, приём смен).
 * Утверждать погашения и вести зарплату по умолчанию может только владелец (администратору выдают отдельно).
 */
export const CORE_PERMISSIONS = definePermissions([
  { key: 'shift.open', roles: ['admin', 'operator'] },
  { key: 'shift.close', roles: ['admin', 'operator'] },
  { key: 'shift.confirm', roles: ['owner', 'admin'] },
  { key: 'reports.view', roles: ['owner', 'admin'] },
  { key: 'discount.apply', roles: ['admin'] },
  { key: 'staff.manage', roles: ['owner', 'admin'] },
  { key: 'settings.manage', roles: ['owner', 'admin'] },
  { key: 'audit.view', roles: ['owner', 'admin'] },
  // Зарплата: ставки, премии и штрафы, авансы и выплаты
  { key: 'payroll.manage', roles: ['owner'] },
]);
