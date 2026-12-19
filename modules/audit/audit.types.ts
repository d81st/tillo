/**
 * Журнал действий — одно описание на сервер и экран (учебник, глава 12): без библиотек, экран импортирует отсюда.
 * Даты — Date (серверные функции передают их датами).
 */

export interface AuditEntry {
  id: number;
  createdAt: Date;
  action: string;
  entity: string;
  entityId: number | null;
  oldValue: unknown;
  newValue: unknown;
  note: string | null;
  user: string | null;
}

export interface AuditPage {
  rows: AuditEntry[];
  total: number;
}
