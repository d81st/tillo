export interface AuditRow {
  id: number;
  createdAt: string;
  action: string;
  entity: string;
  entityId: number | null;
  oldValue: unknown;
  newValue: unknown;
  note: string;
  user: string | null;
}
